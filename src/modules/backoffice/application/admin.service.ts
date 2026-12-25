import { Prisma, type UserService } from '@prisma/client';
import { withoutPassword } from '../../identity/application/identity.mapper';
import { Logger } from '@nestjs/common';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../shared/services/prisma.service';
import { hash } from 'bcryptjs';
import { UserServicesService } from '../../operations/application/user-services.service';
import { REVIEW_QUEUE_APPLICATION_STATUSES } from '../../operations/application/user-service-status';
import {
  getPaidPaymentStatusValues,
  HIDDEN_USER_SERVICE_STATUSES,
  USER_SERVICE_PAYMENT_PENDING_STATUS,
} from '../../operations/application/payment-status';
import { UniqueIDGenerator } from '../../../shared/utils/unique-id.generator';
import { NotificationService } from '../../communication/notification.service';
import type { UpdateApplicationStatusInput } from '../../operations/application/user-services.service';
import { toUserServiceResource } from '../../operations/application/operations.mapper';
import {
  DocumentUploadService,
  type UploadedDocumentFile,
} from '../../operations/application/document-upload.service';
import { toEnquiryResource } from '../../customer/application/customer.mapper';
import {
  normalizeAdminCategoryInput,
  normalizeAdminServiceInput,
  toAdminCategoryResource,
  toAdminServiceResource,
} from './admin.mapper';
import {
  validatePassword,
  PASSWORD_ERROR_MESSAGE,
} from '../../../shared/validators/password.validator';

export type AdminCategoryInput = unknown;

export type AdminServiceInput = unknown;

export type UserLocationInput = {
  address?: string | null;
  city?: string | null;
  pincode?: string | null;
  state?: string | null;
};

export type CreateUserInput = {
  name: string;
  email: string;
  password?: string;
  role: string;
  mobile_number?: string;
  rm_id?: number;
} & UserLocationInput;

export type AssignRMInput = UserLocationInput & {
  user_id: number;
  rm_id: number | null;
};

export type UpdateRoleInput = UserLocationInput & {
  role: string;
};

@Injectable()
export class AdminService {
  private static readonly ACTIVE_SERVICE_TERMINAL_STATUSES = [
    'cancelled',
    'completed',
    'rejected',
  ];

  private static readonly ENQUIRY_STATUSES = ['pending', 'responded', 'closed'];

  constructor(
    private readonly prisma: PrismaService,
    private readonly userServicesService: UserServicesService,
    private readonly notificationService: NotificationService,
    private readonly documentUploadService: DocumentUploadService,
  ) {}

  private normalizeInteger(value: number | string, fieldName: string) {
    const parsed =
      typeof value === 'number' ? value : Number(String(value).trim());

    if (!Number.isInteger(parsed)) {
      throw new BadRequestException(`${fieldName} must be a valid integer`);
    }

    return parsed;
  }

  private normalizeOptionalText(value: string | null | undefined) {
    if (value === null) {
      return null;
    }

    if (value === undefined) {
      return undefined;
    }

    const text = String(value).trim();
    return text ? text : null;
  }

  private normalizeLocationData(data: UserLocationInput = {}) {
    const locationData: Record<string, string | null> = {};

    const address = this.normalizeOptionalText(data.address);
    const city = this.normalizeOptionalText(data.city);
    const pincode = this.normalizeOptionalText(data.pincode);
    const state = this.normalizeOptionalText(data.state);

    if (address !== undefined) locationData.address = address;
    if (city !== undefined) locationData.city = city;
    if (pincode !== undefined) locationData.pincode = pincode;
    if (state !== undefined) locationData.state = state;

    return locationData;
  }

  private assertRegionalManagerLocation(data: UserLocationInput = {}) {
    const state = this.normalizeOptionalText(data.state);
    if (!state) {
      throw new BadRequestException('State is required to generate RM ID');
    }
  }

  private getRegionalManagerIdPrefix(location: UserLocationInput) {
    return UniqueIDGenerator.generateUserUniqueID('regional_manager', {
      ...location,
      series: 1,
    }).slice(0, -4);
  }

  private async generateNextRegionalManagerUniqueId(
    location: UserLocationInput = {},
  ) {
    this.assertRegionalManagerLocation(location);

    const prefix = this.getRegionalManagerIdPrefix(location);
    const existingIds = await this.prisma.user.findMany({
      where: { rmUniqueId: { startsWith: prefix } },
      select: { rmUniqueId: true },
    });

    const latestSeries = existingIds.reduce((latest, user) => {
      const rmUniqueId = user.rmUniqueId;
      if (!rmUniqueId || rmUniqueId.length !== prefix.length + 4) {
        return latest;
      }

      const seriesCode = rmUniqueId.slice(prefix.length);
      if (!/^\d{4}$/.test(seriesCode)) {
        return latest;
      }

      return Math.max(latest, Number(seriesCode));
    }, 0);

    for (
      let series = latestSeries + 1;
      series <= latestSeries + 10 && series <= 9999;
      series += 1
    ) {
      const candidate = UniqueIDGenerator.generateUserUniqueID(
        'regional_manager',
        {
          ...location,
          series,
        },
      );
      const existing = await this.prisma.user.findFirst({
        where: { rmUniqueId: candidate },
        select: { id: true },
      });

      if (!existing) {
        return candidate;
      }
    }

    throw new BadRequestException(
      'Unable to generate a unique regional_manager ID',
    );
  }

  private async generateUniqueUserUniqueId(
    role: 'regional_manager' | 'accountant',
    location: UserLocationInput = {},
  ) {
    if (role === 'regional_manager') {
      return this.generateNextRegionalManagerUniqueId(location);
    }

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const candidate = UniqueIDGenerator.generateUserUniqueID(role, location);
      const existing = await this.prisma.user.findFirst({
        where: { accountantUniqueId: candidate },
        select: { id: true },
      });

      if (!existing) {
        return candidate;
      }
    }

    throw new BadRequestException(`Unable to generate a unique ${role} ID`);
  }

  // ─── User Management ──────────────────────────────────────────────────────

  async getUsers(role?: string) {
    const users = await this.prisma.user.findMany({
      where: role ? { role } : {},
      include: { regionalManager: true, accountant: true },
      orderBy: { createdAt: 'desc' },
    });
    return users.map((user) => ({
      ...withoutPassword(user),
      regionalManager: user.regionalManager
        ? withoutPassword(user.regionalManager)
        : null,
      accountant: user.accountant ? withoutPassword(user.accountant) : null,
    }));
  }

  async getRMs() {
    const rms = await this.prisma.user.findMany({
      where: { role: 'regional_manager' },
      include: {
        _count: {
          select: { assignedUsers: true },
        },
      },
    });

    return rms.map((rm) => ({
      ...withoutPassword(rm),
      assigned_users_count: rm._count.assignedUsers,
    }));
  }

  async getAccountants() {
    const accountants = await this.prisma.user.findMany({
      where: { role: 'accountant' },
      include: {
        _count: {
          select: { assignedAccountants: true },
        },
      },
    });

    return accountants.map((acc) => ({
      ...withoutPassword(acc),
      assigned_users_count: acc._count.assignedAccountants,
    }));
  }

  async storeUser(data: CreateUserInput) {
    const email = data.email.trim().toLowerCase();
    const existingEmail = await this.prisma.user.findUnique({
      where: { email },
    });

    if (existingEmail) {
      throw new BadRequestException(
        'This email address is already registered.',
      );
    }

    if (data.mobile_number) {
      const existingMobile = await this.prisma.user.findFirst({
        where: { mobileNumber: data.mobile_number },
      });

      if (existingMobile) {
        throw new BadRequestException(
          'This mobile number is already registered with another account.',
        );
      }
    }

    if (!data.password || !validatePassword(data.password)) {
      throw new BadRequestException(PASSWORD_ERROR_MESSAGE);
    }

    const hashedPassword = await hash(data.password, 10);

    const userData: Prisma.UserUncheckedCreateInput = {
      name: data.name,
      email,
      password: hashedPassword,
      role: data.role,
      mobileNumber: data.mobile_number,
      rmId: data.rm_id || null,
      ...this.normalizeLocationData(data),
    };

    if (data.role === 'regional_manager') {
      this.assertRegionalManagerLocation(data);
      userData.rmUniqueId = await this.generateUniqueUserUniqueId(
        'regional_manager',
        data,
      );
    } else if (data.role === 'accountant') {
      userData.accountantUniqueId =
        await this.generateUniqueUserUniqueId('accountant');
    }

    const saved = await this.prisma.user.create({ data: userData });

    // Send welcome email
    await this.notificationService.sendWelcomeNotification(saved);

    return withoutPassword(saved);
  }

  async deleteUser(id: number) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id },
      include: { assignedUsers: true, assignedAccountants: true },
    });

    if (user.role === 'super_admin') {
      throw new BadRequestException('Cannot delete Super Admin');
    }

    if (user.role === 'regional_manager' && user.assignedUsers.length > 0) {
      throw new BadRequestException(
        'Cannot delete RM with assigned users. Please reassign first.',
      );
    }

    if (user.role === 'accountant' && user.assignedAccountants.length > 0) {
      throw new BadRequestException(
        'Cannot delete Accountant with assigned users. Please reassign first.',
      );
    }

    const ongoingServicesCount = await this.prisma.userService.count({
      where: {
        userId: id,
        status: {
          notIn: ['completed', 'cancelled', 'rejected'],
        },
      },
    });

    if (ongoingServicesCount > 0) {
      throw new BadRequestException(
        'Cannot delete user because they have ongoing services. Please ensure all services are completed or cancelled first.',
      );
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        const userServices = await tx.userService.findMany({
          where: { userId: id },
          select: { id: true },
        });
        const userServiceIds = userServices.map((s) => s.id);

        if (userServiceIds.length > 0) {
          await tx.serviceRequestDocument.deleteMany({
            where: { userServiceId: { in: userServiceIds } },
          });

          await tx.payment.deleteMany({
            where: { userServiceId: { in: userServiceIds } },
          });

          await tx.userService.deleteMany({
            where: { userId: id },
          });
        }

        await tx.serviceRequestDocument.deleteMany({
          where: { uploadedById: id },
        });

        await tx.payment.deleteMany({
          where: { userId: id },
        });

        await tx.user.delete({ where: { id } });
      });
    } catch (error) {
      if (
        (error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2003') ||
        (error instanceof Error &&
          error.cause &&
          typeof error.cause === 'object' &&
          'code' in error.cause &&
          error.cause.code === '23001')
      ) {
        throw new BadRequestException(
          'Cannot delete user. The user has associated records that could not be automatically deleted.',
        );
      }
      throw error;
    }
  }

  async assignRM(
    userId: number,
    rmId: number | null,
    data: UserLocationInput = {},
  ) {
    userId = this.normalizeInteger(userId, 'user_id');
    rmId =
      rmId === null || rmId === undefined || String(rmId) === ''
        ? null
        : this.normalizeInteger(rmId, 'rm_id');

    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });
    if (user.role !== 'user') {
      throw new BadRequestException('RM can only be assigned to users');
    }

    if (rmId) {
      await this.prisma.user.findFirstOrThrow({
        where: { id: rmId, role: 'regional_manager' },
      });
      const count = await this.prisma.user.count({
        where: { rmId, role: 'user' },
      });
      if (count >= 20 && user.rmId !== rmId) {
        throw new BadRequestException('RM limit reached (max 20)');
      }
      return withoutPassword(
        await this.prisma.user.update({
          where: { id: userId },
          data: {
            rmId,
            ...this.normalizeLocationData(data),
          },
        }),
      );
    } else {
      return withoutPassword(
        await this.prisma.user.update({
          where: { id: userId },
          data: {
            rmId: null,
            ...this.normalizeLocationData(data),
          },
        }),
      );
    }
  }

  async assignAccountant(userId: number, accountantId: number | null) {
    userId = this.normalizeInteger(userId, 'user_id');
    accountantId =
      accountantId === null ||
      accountantId === undefined ||
      String(accountantId) === ''
        ? null
        : this.normalizeInteger(accountantId, 'accountant_id');

    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });
    if (user.role !== 'user') {
      throw new BadRequestException('Accountant can only be assigned to users');
    }

    if (accountantId) {
      const accountant = await this.prisma.user.findFirstOrThrow({
        where: { id: accountantId, role: 'accountant' },
      });

      // Sync active services with the new accountant
      await this.prisma.userService.updateMany({
        where: {
          userId,
          status: {
            notIn: [
              ...AdminService.ACTIVE_SERVICE_TERMINAL_STATUSES,
              'in_cart',
              USER_SERVICE_PAYMENT_PENDING_STATUS,
            ],
          },
        },
        data: { accountantId },
      });

      const updatedUser = await this.prisma.user.update({
        where: { id: userId },
        data: { accountantId },
      });

      // Notify the accountant
      await this.notificationService
        .sendAccountantAssignmentNotification(accountant, user)
        .catch(() =>
          Logger.error(
            { event: 'accountant_notification_failed' },
            'AdminService',
          ),
        );

      return withoutPassword(updatedUser);
    } else {
      await this.prisma.userService.updateMany({
        where: {
          userId,
          status: {
            notIn: [
              ...AdminService.ACTIVE_SERVICE_TERMINAL_STATUSES,
              'in_cart',
              USER_SERVICE_PAYMENT_PENDING_STATUS,
            ],
          },
        },
        data: { accountantId: null },
      });

      return withoutPassword(
        await this.prisma.user.update({
          where: { id: userId },
          data: { accountantId: null },
        }),
      );
    }
  }

  async updateRole(id: number, roleOrData: string | UpdateRoleInput) {
    id = this.normalizeInteger(id, 'id');

    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id },
      include: { assignedUsers: true, assignedAccountants: true },
    });

    const role =
      typeof roleOrData === 'string'
        ? roleOrData
        : String(roleOrData.role || '');

    if (!role) {
      throw new BadRequestException('Role is required');
    }

    if (
      user.role === 'regional_manager' &&
      role !== 'regional_manager' &&
      user.assignedUsers.length > 0
    ) {
      throw new BadRequestException(
        'Cannot change this RM role while users are assigned. Please reassign first.',
      );
    }

    if (
      user.role === 'accountant' &&
      role !== 'accountant' &&
      user.assignedAccountants.length > 0
    ) {
      throw new BadRequestException(
        'Cannot change this Accountant role while users are assigned. Please reassign first.',
      );
    }

    const updateData: Prisma.UserUncheckedUpdateInput = { role };
    if (typeof roleOrData !== 'string') {
      Object.assign(updateData, this.normalizeLocationData(roleOrData));
    }

    if (role !== 'user') {
      updateData.rmId = null;
      updateData.accountantId = null;
    }

    // Auto-generate unique IDs on role promotion
    if (role === 'regional_manager' && !user.rmUniqueId) {
      const location = {
        address:
          typeof roleOrData !== 'string' && roleOrData.address !== undefined
            ? roleOrData.address
            : user.address,
        city:
          typeof roleOrData !== 'string' && roleOrData.city !== undefined
            ? roleOrData.city
            : user.city,
        pincode:
          typeof roleOrData !== 'string' && roleOrData.pincode !== undefined
            ? roleOrData.pincode
            : user.pincode,
        state:
          typeof roleOrData !== 'string' && roleOrData.state !== undefined
            ? roleOrData.state
            : user.state,
      };

      this.assertRegionalManagerLocation(location);
      updateData.rmUniqueId = await this.generateUniqueUserUniqueId(
        'regional_manager',
        location,
      );
    } else if (role === 'accountant' && !user.accountantUniqueId) {
      updateData.accountantUniqueId =
        await this.generateUniqueUserUniqueId('accountant');
    }

    return withoutPassword(
      await this.prisma.user.update({
        where: { id },
        data: updateData,
      }),
    );
  }

  // ─── Category Management ──────────────────────────────────────────────────

  async getCategories() {
    const categories = await this.prisma.serviceCategory.findMany({
      include: {
        _count: {
          select: { services: true },
        },
      },
      orderBy: { name: 'asc' },
    });

    return categories.map((cat) =>
      toAdminCategoryResource({
        ...cat,
        services_count: cat._count.services,
      }),
    );
  }

  async storeCategory(data: AdminCategoryInput) {
    const normalized = normalizeAdminCategoryInput(data);

    if (!normalized.name) {
      throw new BadRequestException('Category name is required');
    }

    const slug = this.slugify(normalized.name);

    try {
      const saved = await this.prisma.serviceCategory.create({
        data: {
          ...normalized,
          name: normalized.name,
          slug,
        },
      });
      return toAdminCategoryResource(saved);
    } catch (error) {
      this.rethrowFriendlyConstraintError(error, 'Category');
      throw error;
    }
  }

  async updateCategory(id: number, data: AdminCategoryInput) {
    const normalized = normalizeAdminCategoryInput(data);
    const updateData = {
      ...normalized,
      slug: normalized.name ? this.slugify(normalized.name) : undefined,
    };

    if (normalized.name) {
      updateData.slug = this.slugify(normalized.name);
    }

    try {
      const saved = await this.prisma.serviceCategory.update({
        where: { id },
        data: updateData,
      });
      return toAdminCategoryResource(saved);
    } catch (error) {
      this.rethrowFriendlyConstraintError(error, 'Category');
      throw error;
    }
  }

  async deleteCategory(id: number) {
    const category = await this.prisma.serviceCategory.findUniqueOrThrow({
      where: { id },
      include: { services: true },
    });
    if (category.services.length > 0) {
      throw new BadRequestException(
        'Cannot delete category with existing services',
      );
    }
    await this.prisma.serviceCategory.delete({ where: { id } });
  }

  // ─── Service Management ───────────────────────────────────────────────────

  async getServices() {
    const services = await this.prisma.service.findMany({
      include: { category: true },
      orderBy: { id: 'desc' },
    });

    return services.map(toAdminServiceResource);
  }

  async getService(id: number) {
    const service = await this.prisma.service.findUniqueOrThrow({
      where: { id },
      include: { category: true, documents: true },
    });

    return toAdminServiceResource(service);
  }

  async storeService(data: AdminServiceInput) {
    const normalized = normalizeAdminServiceInput(data);

    if (!normalized.name) {
      throw new BadRequestException('Service name is required');
    }

    if (!normalized.serviceCategoryId) {
      throw new BadRequestException('service_category_id is required');
    }

    await this.ensureCategoryExists(normalized.serviceCategoryId);

    try {
      const saved = await this.prisma.service.create({
        data: {
          ...normalized,
          name: normalized.name,
          serviceCategoryId: normalized.serviceCategoryId,
          slug: this.slugify(normalized.name),
        },
      });
      return this.getService(saved.id);
    } catch (error) {
      this.rethrowFriendlyConstraintError(error, 'Service');
      throw error;
    }
  }

  async updateService(id: number, data: AdminServiceInput) {
    const normalized = normalizeAdminServiceInput(data);

    if (normalized.serviceCategoryId !== undefined) {
      await this.ensureCategoryExists(normalized.serviceCategoryId);
    }

    const updateData = {
      ...normalized,
      slug: normalized.name ? this.slugify(normalized.name) : undefined,
    };
    if (normalized.name) {
      updateData.slug = this.slugify(normalized.name);
    }

    try {
      await this.prisma.service.update({
        where: { id },
        data: updateData,
      });
      return this.getService(id);
    } catch (error) {
      this.rethrowFriendlyConstraintError(error, 'Service');
      throw error;
    }
  }

  async deleteService(id: number) {
    await this.prisma.service.findUniqueOrThrow({ where: { id } });

    try {
      await this.prisma.service.delete({ where: { id } });
    } catch (error) {
      if (this.isConstraintError(error)) {
        throw new BadRequestException(
          'Cannot delete service with existing applications or linked documents',
        );
      }

      throw error;
    }
  }

  // ─── Enquiry Management ───────────────────────────────────────────────────

  async getEnquiries() {
    const enquiries = await this.prisma.enquiry.findMany({
      orderBy: { createdAt: 'desc' },
    });
    return enquiries.map(toEnquiryResource);
  }

  async updateEnquiryStatus(id: number, status: string) {
    if (!AdminService.ENQUIRY_STATUSES.includes(status)) {
      throw new BadRequestException('Invalid enquiry status');
    }

    const saved = await this.prisma.enquiry.update({
      where: { id },
      data: { status },
    });
    return toEnquiryResource(saved);
  }

  async deleteEnquiry(id: number) {
    await this.prisma.enquiry.delete({ where: { id } });
  }

  // ─── Application Management ───────────────────────────────────────────────

  async getAllServiceApplications(
    status?: string,
    applicationDate?: string,
    timezoneOffsetMinutes?: number,
  ) {
    return this.userServicesService.getAllServices(
      status,
      applicationDate,
      timezoneOffsetMinutes,
    );
  }

  async getServiceApplication(id: number) {
    const userService = await this.prisma.userService.findUniqueOrThrow({
      where: { id },
      include: {
        user: true,
        service: { include: { category: true } },
        accountant: true,
      },
    });

    await this.userServicesService.populateRequestDocuments(userService);
    await this.userServicesService.populateLatestPayments(userService);

    return toUserServiceResource(userService);
  }

  async updateApplicationStatus(
    id: number,
    data: UpdateApplicationStatusInput,
  ) {
    id = this.normalizeInteger(id, 'application_id');
    const result = await this.userServicesService.updateApplicationStatus(
      id,
      data,
    );

    // Send finalized notification if marked completed/approved
    if (data.status === 'completed' || data.status === 'approved') {
      const userService = await this.prisma.userService.findUnique({
        where: { id },
        include: { user: true, service: true },
      });
      if (userService?.user) {
        await this.notificationService
          .sendServiceFinalizedNotification(userService.user, userService)
          .catch(() =>
            Logger.error(
              { event: 'admin_notification_failed' },
              'AdminService',
            ),
          );
      }
    }

    return result;
  }

  async assignAccountantToService(id: number, accountantId: number) {
    id = this.normalizeInteger(id, 'application_id');
    accountantId = this.normalizeInteger(accountantId, 'accountant_id');

    const accountant = await this.prisma.user.findFirst({
      where: { id: accountantId, role: 'accountant' },
    });
    if (!accountant) throw new NotFoundException('Accountant not found');

    const result = await this.userServicesService.assignAccountantToService(
      id,
      accountantId,
    );

    // Notify accountant
    const userService = await this.prisma.userService.findUnique({
      where: { id },
      include: { user: true, service: true },
    });
    if (userService) {
      await this.notificationService
        .sendServiceAssignmentNotification(accountant, userService)
        .catch(() =>
          Logger.error({ event: 'admin_notification_failed' }, 'AdminService'),
        );
    }

    return result;
  }

  async updateDocumentStatus(
    applicationId: number,
    docId: number,
    status: 'verified' | 'rejected',
    notes?: string,
  ) {
    return this.userServicesService.verifyDocument(
      applicationId,
      docId,
      status,
      notes,
    );
  }

  async replaceClientApprovalDocument(
    adminId: number,
    applicationId: number,
    docId: number,
    file: UploadedDocumentFile | undefined,
    notes?: string,
  ) {
    if (!file) {
      throw new BadRequestException('Corrected document is required');
    }

    const document = await this.prisma.serviceRequestDocument.findFirst({
      where: {
        id: docId,
        userServiceId: applicationId,
      },
      include: {
        uploadedBy: true,
      },
    });

    if (!document) {
      throw new NotFoundException('Document not found');
    }

    const uploaderRole = String(document.uploadedBy?.role || '').toLowerCase();
    const documentType = String(document.documentType || '').toLowerCase();

    if (uploaderRole === 'user' || uploaderRole === 'customer') {
      throw new BadRequestException(
        'Client-uploaded documents cannot be replaced by an administrator',
      );
    }

    if (!['client', 'client_document'].includes(documentType)) {
      throw new BadRequestException(
        'Only documents sent for client approval can be replaced',
      );
    }

    if (
      !['rejected', 'correction', 'correction_requested'].includes(
        String(document.status || '').toLowerCase(),
      )
    ) {
      throw new BadRequestException(
        'This document is not awaiting an administrator correction',
      );
    }

    const admin = await this.prisma.user.findUnique({
      where: { id: adminId },
    });
    const trimmedNote = notes?.trim();
    const responseNote = trimmedNote
      ? admin?.name
        ? `Admin (${admin.name}): ${trimmedNote}`
        : `Admin: ${trimmedNote}`
      : '';
    const existingNotes =
      typeof document.notes === 'string' ? document.notes.trim() : '';
    const combinedNotes = [existingNotes, responseNote]
      .filter(Boolean)
      .join('\n\n');

    await this.documentUploadService.replaceDocument(
      document.id,
      adminId,
      file,
      combinedNotes || undefined,
    );

    return this.getServiceApplication(applicationId);
  }

  // ─── Details & Stats ──────────────────────────────────────────────────────

  async getRegionalManagerDetails(id: number) {
    const rm = await this.prisma.user.findFirstOrThrow({
      where: { id, role: 'regional_manager' },
      include: { assignedUsers: { include: { accountant: true } } },
    });

    const managedUserIds = Array.isArray(rm.assignedUsers)
      ? rm.assignedUsers.map((u) => u.id)
      : [];

    const activeServicesCount =
      managedUserIds.length > 0
        ? await this.prisma.userService.count({
            where: {
              userId: { in: managedUserIds },
              paymentStatus: { in: getPaidPaymentStatusValues() },
              status: { notIn: [...HIDDEN_USER_SERVICE_STATUSES] },
            },
          })
        : 0;

    const totalRevenueResult =
      managedUserIds.length > 0
        ? await this.prisma.userService.aggregate({
            where: {
              userId: { in: managedUserIds },
              paymentStatus: { in: getPaidPaymentStatusValues() },
              status: { notIn: [...HIDDEN_USER_SERVICE_STATUSES] },
            },
            _sum: { amount: true },
          })
        : { _sum: { amount: 0 } };

    return {
      ...withoutPassword(rm),
      assignedUsers: rm.assignedUsers.map((user) => ({
        ...withoutPassword(user),
        accountant: user.accountant ? withoutPassword(user.accountant) : null,
      })),
      active_services_count: activeServicesCount,
      total_revenue: Number(totalRevenueResult._sum.amount ?? 0),
      performance_score: this.calculateRmPerformanceScore(
        rm.assignedUsers.length,
        0,
      ),
    };
  }

  async getAccountantDetails(id: number) {
    const accountant = await this.prisma.user.findFirstOrThrow({
      where: { id, role: 'accountant' },
      include: { assignedAccountants: { include: { regionalManager: true } } },
    });

    const services = await this.prisma.userService.findMany({
      where: {
        accountantId: id,
        paymentStatus: { in: getPaidPaymentStatusValues() },
        status: { notIn: [...HIDDEN_USER_SERVICE_STATUSES] },
      },
      include: {
        user: { include: { regionalManager: true } },
        service: { include: { category: true } },
      },
    });

    const totalRevenueResult = await this.prisma.userService.aggregate({
      where: {
        accountantId: id,
        paymentStatus: { in: getPaidPaymentStatusValues() },
        status: { notIn: [...HIDDEN_USER_SERVICE_STATUSES] },
      },
      _sum: { amount: true },
    });

    const completionRate = this.calculateAccountantCompletionRate(services);
    return {
      ...withoutPassword(accountant),
      assignedAccountants: accountant.assignedAccountants.map((user) => ({
        ...withoutPassword(user),
        regionalManager: user.regionalManager
          ? withoutPassword(user.regionalManager)
          : null,
      })),
      services: services.map((service) => ({
        ...service,
        user: {
          ...withoutPassword(service.user),
          regionalManager: service.user.regionalManager
            ? withoutPassword(service.user.regionalManager)
            : null,
        },
      })),
      active_services_count: services.length,
      total_revenue: Number(totalRevenueResult._sum.amount ?? 0),
      completion_rate: completionRate,
      performance_score: this.calculateAccountantPerformanceScore(
        services.length,
        completionRate,
      ),
    };
  }

  async getUserDetails(id: number) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id },
      include: {
        regionalManager: true,
        accountant: true,
        assignedUsers: true,
        assignedAccountants: true,
      },
    });
    return {
      ...withoutPassword(user),
      regionalManager: user.regionalManager
        ? withoutPassword(user.regionalManager)
        : null,
      accountant: user.accountant ? withoutPassword(user.accountant) : null,
      assignedUsers: user.assignedUsers.map(withoutPassword),
      assignedAccountants: user.assignedAccountants.map(withoutPassword),
    };
  }

  // ─── Private Helpers ──────────────────────────────────────────────────────

  private calculateRmPerformanceScore(
    userCount: number,
    accountantCount: number,
  ) {
    const score = userCount * 1 + accountantCount * 2;
    if (score >= 40) return 'Excellent';
    if (score >= 25) return 'Good';
    if (score >= 10) return 'Average';
    if (score >= 1) return 'Needs Improvement';
    return 'Inactive';
  }

  private calculateAccountantCompletionRate(
    services: Pick<UserService, 'status'>[],
  ) {
    if (services.length === 0) return 0;
    const completed = services.filter((s) => s.status === 'completed').length;
    return Math.round((completed / services.length) * 100);
  }

  private calculateAccountantPerformanceScore(
    userCount: number,
    completionRate: number,
  ) {
    const score = completionRate * 0.5 + userCount * 2;
    if (score >= 80) return 'Excellent';
    if (score >= 60) return 'Good';
    if (score >= 40) return 'Average';
    if (score >= 20) return 'Needs Improvement';
    return 'Inactive';
  }

  async getStats() {
    const totalUsers = await this.prisma.user.count({
      where: { role: 'user' },
    });
    const pendingApplications = await this.prisma.userService.count({
      where: {
        status: {
          in: [...REVIEW_QUEUE_APPLICATION_STATUSES],
        },
      },
    });

    // Simple revenue calculation (sum of all paid services)
    const revenueResult = await this.prisma.userService.aggregate({
      where: {
        status: { notIn: [...HIDDEN_USER_SERVICE_STATUSES] },
        paymentStatus: { in: getPaidPaymentStatusValues() },
      },
      _sum: { amount: true },
    });

    const totalRevenue = Number(revenueResult._sum.amount || 0);

    return {
      total_users: totalUsers,
      pending_applications: pendingApplications,
      total_revenue: totalRevenue,
    };
  }

  async getActivity() {
    // Fetch recent users
    const recentUsers = await this.prisma.user.findMany({
      orderBy: { createdAt: 'desc' },
      take: 5,
    });

    // Fetch recent service applications
    const recentServices = await this.prisma.userService.findMany({
      where: {
        paymentStatus: { in: getPaidPaymentStatusValues() },
        status: { notIn: [...HIDDEN_USER_SERVICE_STATUSES] },
      },
      include: { user: true, service: true },
      orderBy: { createdAt: 'desc' },
      take: 5,
    });

    // Map them into a unified activity feed format
    const activities = [
      ...(Array.isArray(recentUsers) ? recentUsers : []).map((u) => ({
        id: `user-${u.id}`,
        type: 'new_user',
        message: `New user registered: ${u.name}`,
        date: u.createdAt,
      })),
      ...(Array.isArray(recentServices) ? recentServices : []).map((s) => ({
        id: `service-${s.id}`,
        type: 'service_applied',
        message: `${s.user?.name || 'User'} applied for ${s.service?.name || 'a service'}`,
        date: s.createdAt,
      })),
    ]
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      .slice(0, 10);

    return activities;
  }

  private slugify(value: string) {
    return value
      .toLowerCase()
      .replace(/ /g, '-')
      .replace(/[^\w-]+/g, '');
  }

  private async ensureCategoryExists(serviceCategoryId: number) {
    const category = await this.prisma.serviceCategory.findUnique({
      where: { id: serviceCategoryId },
    });

    if (!category) {
      throw new NotFoundException('Category not found');
    }
  }

  private rethrowFriendlyConstraintError(error: unknown, resourceName: string) {
    if (!this.isConstraintError(error)) {
      return;
    }

    throw new BadRequestException(
      `${resourceName} could not be saved because one of its values conflicts with existing data`,
    );
  }

  private isConstraintError(error: unknown) {
    const message = (error instanceof Error ? error.message : '').toLowerCase();

    return (
      message.includes('duplicate') ||
      message.includes('unique') ||
      message.includes('constraint') ||
      message.includes('foreign key') ||
      message.includes('p2002') || // Prisma unique constraint error
      message.includes('p2003') // Prisma foreign key constraint error
    );
  }
}
