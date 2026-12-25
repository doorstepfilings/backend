import {
  Injectable,
  BadRequestException,
  NotFoundException,
  Logger,
  InternalServerErrorException,
  NotImplementedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  Prisma,
  type Payment,
  type Service,
  type User,
  type UserService,
} from '@prisma/client';
import { PrismaService } from '../../../shared/database/prisma.service';
import { resolvePaymentServiceIds } from '../domain/payment-service-ids';
import { UniqueIDGenerator } from '../../../shared/utils/unique-id.generator';
import { NotificationService } from '../../communication/notification.service';
import { PdfService } from '../../../shared/pdf/pdf.service';
import {
  getActivePaymentStatusValues,
  getPaidPaymentStatusValues,
  isPaidPaymentStatus,
  isSettledPaymentRecord,
  normalizePaymentStatus,
  PAYMENT_STATUS,
  resolveDismissedPaymentStatus,
  USER_SERVICE_PAYMENT_PENDING_STATUS,
} from '../domain/payment-status';
import Razorpay from 'razorpay';
import * as crypto from 'crypto';

export type VerifyPaymentPayload = {
  is_cart?: boolean;
  payment_id: number; // This is the payment table ID in legacy, but here it's used as a ref
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

type RelatedService = UserService & { service?: Service | null };
type PaymentRecord = Payment & {
  user?: User | null;
  userService?: RelatedService | null;
};

function jsonObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function paymentNotes(value: Prisma.JsonValue): Prisma.JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {};
}
function textValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

type PaymentOrderItemResource = {
  application_unique_id: string | null;
  id: number;
  name: string;
  price: number;
  service_id: number;
  status: string;
};

type PaymentOrderResource = {
  amount: number;
  created_at: Date;
  currency: string;
  gst_amount: number;
  id: number;
  invoice_available: boolean;
  invoice_unique_id: string | null;
  items: PaymentOrderItemResource[];
  order_unique_id: string | null;
  payment_provider: string;
  payment_provider_order_id: string | null;
  payment_provider_transaction_id: string | null;
  payment_status: string;
  status: string;
  subtotal: number;
};

@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);
  private readonly razorpay: Razorpay;
  private static readonly GST_RATE = 0.18;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly notificationService: NotificationService,
    private readonly pdfService: PdfService,
  ) {
    this.razorpay = new Razorpay({
      key_id: this.configService.getOrThrow<string>('RAZORPAY_KEY_ID'),
      key_secret: this.configService.getOrThrow<string>('RAZORPAY_KEY_SECRET'),
    });
  }

  async createOrder(userId: number, userServiceId: number) {
    const userService = await this.prisma.userService.findFirst({
      where: { id: userServiceId, userId },
      include: { service: true, user: true },
    });

    if (!userService) {
      throw new NotFoundException('User service not found');
    }

    if (isPaidPaymentStatus(userService.paymentStatus)) {
      throw new BadRequestException('This service has already been paid for');
    }

    const totals = this.calculateTotals(userService.amount);

    const options = {
      amount: totals.amountPaise,
      currency: 'INR',
      receipt: `receipt_${userService.id}`,
      notes: {
        user_service_id: userService.id,
        service_name: userService.service?.name,
      },
    };

    try {
      const order = await this.createRazorpayOrder(options);

      await this.prisma.payment.updateMany({
        where: {
          userId,
          userServiceId: userService.id,
          paymentStatus: {
            in: getActivePaymentStatusValues(),
          },
        },
        data: {
          paymentProviderStatus: 'cancelled',
          paymentStatus: PAYMENT_STATUS.CANCELLED,
          status: PAYMENT_STATUS.CANCELLED,
        },
      });

      const paymentDraftData = {
        amount: totals.grandTotal,
        currency: 'INR',
        notes: {
          user_service_id: userService.id,
        },
        paymentProviderOrderId: order.id,
        paymentProviderStatus: 'created',
        paymentProviderTransactionId: null,
        paymentStatus: PAYMENT_STATUS.CREATED,
        status: PAYMENT_STATUS.CREATED,
      };

      const payment = await this.prisma.payment.create({
        data: {
          userId: userService.userId,
          userServiceId: userService.id,
          orderUniqueId: UniqueIDGenerator.generateOrderID(),
          invoiceUniqueId: UniqueIDGenerator.generateInvoiceID(),
          ...paymentDraftData,
        },
      });

      await this.prisma.userService.update({
        where: { id: userService.id },
        data: {
          paymentStatus: PAYMENT_STATUS.CREATED,
          status: USER_SERVICE_PAYMENT_PENDING_STATUS,
        },
      });

      return {
        amount: totals.grandTotal,
        amount_paise: totals.amountPaise,
        base_amount: totals.baseAmount,
        gst_amount: totals.gstAmount,
        grand_total: totals.grandTotal,
        invoice_unique_id: payment.invoiceUniqueId,
        is_cart: false,
        order_unique_id: payment.orderUniqueId,
        razorpay_order_id: order.id,
        currency: 'INR',
        key_id: this.configService.get<string>('RAZORPAY_KEY_ID'),
        payment_id: payment.id, // Internal payment record ID
        service_ids: [String(userService.id)],
      };
    } catch {
      this.logger.warn({ event: 'payment_order_creation_failed' });
      throw new BadRequestException(
        'Unable to create payment order. Please retry or contact support.',
      );
    }
  }

  async createCartOrder(userId: number) {
    const items = await this.prisma.userService.findMany({
      where: { userId, status: 'in_cart' },
      include: { service: true },
    });

    if (items.length === 0) {
      throw new BadRequestException('Cart is empty');
    }

    const subtotal = items.reduce(
      (sum, item) => sum + Number(item.amount || 0),
      0,
    );
    const totals = this.calculateTotals(subtotal);

    const options = {
      amount: totals.amountPaise,
      currency: 'INR',
      receipt: `cart_${userId}_${Date.now()}`,
      notes: {
        cart_item_ids: items.map((item) => item.id),
        user_id: userId,
        items_count: items.length,
      },
    };

    try {
      const order = await this.createRazorpayOrder(options);

      await this.prisma.payment.updateMany({
        where: {
          userId,
          userServiceId: null,
          paymentStatus: {
            in: getActivePaymentStatusValues(),
          },
        },
        data: {
          paymentProviderStatus: 'cancelled',
          paymentStatus: PAYMENT_STATUS.CANCELLED,
          status: PAYMENT_STATUS.CANCELLED,
        },
      });

      const paymentDraftData = {
        amount: totals.grandTotal,
        currency: 'INR',
        notes: {
          cart_item_ids: items.map((item) => item.id),
          items_count: items.length,
          user_id: userId,
        },
        paymentProviderOrderId: order.id,
        paymentProviderStatus: 'created',
        paymentProviderTransactionId: null,
        paymentStatus: PAYMENT_STATUS.CREATED,
        status: PAYMENT_STATUS.CREATED,
      };

      const payment = await this.prisma.payment.create({
        data: {
          userId,
          orderUniqueId: UniqueIDGenerator.generateOrderID(),
          invoiceUniqueId: UniqueIDGenerator.generateInvoiceID(),
          ...paymentDraftData,
        },
      });

      await this.prisma.userService.updateMany({
        where: { id: { in: items.map((item) => item.id) } },
        data: { paymentStatus: PAYMENT_STATUS.CREATED },
      });

      return {
        amount: totals.grandTotal,
        amount_paise: totals.amountPaise,
        base_amount: totals.baseAmount,
        gst_amount: totals.gstAmount,
        grand_total: totals.grandTotal,
        invoice_unique_id: payment.invoiceUniqueId,
        is_cart: true,
        order_unique_id: payment.orderUniqueId,
        razorpay_order_id: order.id,
        currency: 'INR',
        key_id: this.configService.get<string>('RAZORPAY_KEY_ID'),
        payment_id: payment.id, // Internal payment record ID
        service_ids: items.map((item) => String(item.id)),
      };
    } catch {
      this.logger.warn({ event: 'payment_order_creation_failed' });
      throw new BadRequestException(
        'Unable to create cart payment order. Please retry or contact support.',
      );
    }
  }

  async verifyPayment(userId: number, payload: VerifyPaymentPayload) {
    const secret = this.configService.get<string>('RAZORPAY_KEY_SECRET');
    const body = payload.razorpay_order_id + '|' + payload.razorpay_payment_id;

    const expectedSignature = crypto
      .createHmac('sha256', secret!)
      .update(body)
      .digest('hex');

    if (
      !/^[a-f\d]{64}$/i.test(payload.razorpay_signature) ||
      !crypto.timingSafeEqual(
        Buffer.from(expectedSignature, 'hex'),
        Buffer.from(payload.razorpay_signature, 'hex'),
      )
    ) {
      throw new BadRequestException('Invalid payment signature');
    }

    return this.captureAuthorizedPayment({
      paymentId: payload.payment_id,
      razorpayOrderId: payload.razorpay_order_id,
      razorpayPaymentId: payload.razorpay_payment_id,
      userId,
    });
  }

  async failPayment(userId: number, paymentId: number, reason?: string) {
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, userId },
    });

    if (!payment) {
      throw new NotFoundException('Payment record not found');
    }

    if (isSettledPaymentRecord(payment)) {
      return { success: true, status: PAYMENT_STATUS.PAID };
    }

    const nextStatus = resolveDismissedPaymentStatus(reason);

    await this.prisma.payment.update({
      where: { id: paymentId },
      data: {
        paymentProviderStatus: nextStatus.toLowerCase(),
        paymentStatus: nextStatus,
        status: nextStatus,
        notes: {
          ...paymentNotes(payment.notes),
          failure_reason: reason || 'User cancelled or gateway failure',
        },
      },
    });

    await this.syncRelatedUserServicesAfterFailedPayment(payment, nextStatus);

    return { success: true, status: nextStatus };
  }

  async processRefund(paymentId: number, reason?: string) {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: { userService: true },
    });

    if (!payment) {
      throw new NotFoundException('Payment not found');
    }

    if (normalizePaymentStatus(payment.status) === PAYMENT_STATUS.REFUNDED) {
      throw new BadRequestException('Payment has already been refunded');
    }

    if (!this.isPaymentSettled(payment)) {
      throw new BadRequestException('Only paid payments can be refunded');
    }

    // This legacy route never sent a provider refund. Never mark money refunded without verified evidence.
    void reason;
    throw new NotImplementedException(
      'Automatic refunds are not enabled. Reconcile the refund with the payment provider.',
    );
  }

  private calculateTotals(
    amount: number | string | Prisma.Decimal | null | undefined,
  ) {
    const baseAmount = Number(amount || 0);
    const gstAmount = baseAmount * PaymentService.GST_RATE;
    const grandTotal = Math.round(baseAmount + gstAmount);
    const amountPaise = Math.round(grandTotal * 100);

    return {
      amountPaise,
      baseAmount,
      gstAmount,
      grandTotal,
    };
  }

  private createRazorpayOrder(options: {
    amount: number;
    currency: string;
    notes: Record<string, unknown>;
    receipt: string;
  }) {
    return (
      this.razorpay.orders.create as unknown as (
        request: typeof options,
      ) => Promise<{ id: string }>
    )(options);
  }

  async handleWebhookEvent(body: unknown, signature: string, rawBody?: string) {
    const secret = this.configService.get<string>('RAZORPAY_WEBHOOK_SECRET');

    if (!secret) {
      throw new InternalServerErrorException(
        'Payment webhook verification is not configured',
      );
    }

    if (!rawBody || !/^[a-f\d]{64}$/i.test(signature ?? '')) {
      throw new BadRequestException('Invalid webhook signature');
    }

    const expectedSignature = crypto
      .createHmac('sha256', secret)
      .update(rawBody)
      .digest();
    const receivedSignature = Buffer.from(signature, 'hex');

    if (!crypto.timingSafeEqual(receivedSignature, expectedSignature)) {
      throw new BadRequestException('Invalid webhook signature');
    }

    const envelope = jsonObject(body);
    const payload = jsonObject(envelope.payload);
    const event = textValue(envelope.event);
    this.logger.log({ event: 'payment_webhook_received' });

    if (event === 'payment.captured') {
      const paymentEntity = jsonObject(jsonObject(payload.payment).entity);
      const razorpayOrderId = textValue(paymentEntity.order_id);
      const razorpayPaymentId = textValue(paymentEntity.id);

      if (razorpayOrderId && razorpayPaymentId) {
        await this.captureAuthorizedPayment({
          razorpayOrderId,
          razorpayPaymentId,
        });
      }
    }

    if (event === 'payment.failed') {
      const paymentEntity = jsonObject(jsonObject(payload.payment).entity);
      const razorpayOrderId = textValue(paymentEntity.order_id);
      const failureReason =
        textValue(paymentEntity.error_description) ||
        textValue(paymentEntity.error_reason) ||
        'Payment failed at gateway';

      if (razorpayOrderId) {
        await this.failPaymentByProviderOrderId(razorpayOrderId, failureReason);
      }
    }

    if (event === 'refund.processed') {
      const refundEntity = jsonObject(jsonObject(payload.refund).entity);
      const razorpayPaymentId = textValue(refundEntity.payment_id);

      if (razorpayPaymentId) {
        const payment = await this.prisma.payment.findFirst({
          where: {
            paymentProviderTransactionId: razorpayPaymentId,
          },
        });

        if (payment) {
          await this.prisma.payment.update({
            where: { id: payment.id },
            data: {
              refundStatus: 'processed',
              refundId: textValue(refundEntity.id),
            },
          });
        }
      }
    }

    return { status: 'ok' };
  }

  private async captureAuthorizedPayment(params: {
    paymentId?: number;
    razorpayOrderId: string;
    razorpayPaymentId: string;
    userId?: number;
  }) {
    const payment = params.paymentId
      ? await this.prisma.payment.findFirst({
          where: {
            id: params.paymentId,
            ...(params.userId ? { userId: params.userId } : {}),
          },
        })
      : await this.prisma.payment.findFirst({
          where: {
            paymentProviderOrderId: params.razorpayOrderId,
          },
        });

    if (!payment) {
      throw new NotFoundException('Payment record not found');
    }

    if (payment.paymentProviderOrderId !== params.razorpayOrderId) {
      throw new BadRequestException(
        'Razorpay order does not match the stored payment record',
      );
    }

    if (
      payment.paymentProviderTransactionId &&
      payment.paymentProviderTransactionId !== params.razorpayPaymentId
    ) {
      throw new BadRequestException(
        'This payment record has already been captured with a different Razorpay payment id',
      );
    }

    const duplicatePayment = await this.prisma.payment.findFirst({
      where: {
        id: { not: payment.id },
        paymentProviderTransactionId: params.razorpayPaymentId,
      },
    });

    if (duplicatePayment) {
      throw new BadRequestException(
        'This Razorpay payment has already been linked to another order',
      );
    }

    const transitionedToPaid = await this.prisma.payment.updateMany({
      where: {
        id: payment.id,
        paymentStatus: {
          notIn: getPaidPaymentStatusValues(),
        },
      },
      data: {
        paymentProviderOrderId: params.razorpayOrderId,
        paymentProviderStatus: 'captured',
        paymentProviderTransactionId: params.razorpayPaymentId,
        paymentStatus: PAYMENT_STATUS.PAID,
        status: PAYMENT_STATUS.PAID,
      },
    });

    if (transitionedToPaid.count === 0) {
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: {
          paymentProviderOrderId: params.razorpayOrderId,
          paymentProviderStatus: 'captured',
          paymentProviderTransactionId: params.razorpayPaymentId,
          paymentStatus: PAYMENT_STATUS.PAID,
          status:
            normalizePaymentStatus(payment.status) === PAYMENT_STATUS.REFUNDED
              ? PAYMENT_STATUS.REFUNDED
              : PAYMENT_STATUS.PAID,
        },
      });
    }

    const hydratedPayment = await this.prisma.payment.findUnique({
      where: { id: payment.id },
      include: {
        user: true,
        userService: { include: { service: true } },
      },
    });

    if (!hydratedPayment)
      throw new NotFoundException('Payment no longer exists');
    await this.syncRelatedUserServicesAfterSuccessfulPayment(hydratedPayment);

    if (transitionedToPaid.count > 0) {
      this.queuePaymentSuccessNotification(hydratedPayment);
    }

    return this.buildPaymentVerificationResponse(hydratedPayment);
  }

  private async failPaymentByProviderOrderId(
    razorpayOrderId: string,
    reason?: string,
  ) {
    const payment = await this.prisma.payment.findFirst({
      where: { paymentProviderOrderId: razorpayOrderId },
    });

    if (!payment || this.isPaymentSettled(payment)) {
      return;
    }

    const nextStatus = resolveDismissedPaymentStatus(reason);

    await this.prisma.payment.update({
      where: { id: payment.id },
      data: {
        paymentProviderStatus: nextStatus.toLowerCase(),
        paymentStatus: nextStatus,
        status: nextStatus,
        notes: {
          ...paymentNotes(payment.notes),
          failure_reason: reason || 'User cancelled or gateway failure',
        },
      },
    });

    await this.syncRelatedUserServicesAfterFailedPayment(payment, nextStatus);
  }

  private async syncRelatedUserServicesAfterSuccessfulPayment(
    payment: PaymentRecord,
  ) {
    const serviceIds = resolvePaymentServiceIds(payment);

    if (serviceIds.length === 0) {
      return;
    }

    await this.prisma.userService.updateMany({
      where: {
        id: { in: serviceIds },
        userId: payment.userId,
        OR: [
          {
            paymentStatus: {
              notIn: getPaidPaymentStatusValues(),
            },
          },
          {
            status: {
              in: ['applied', 'in_cart', USER_SERVICE_PAYMENT_PENDING_STATUS],
            },
          },
        ],
      },
      data: {
        paymentStatus: PAYMENT_STATUS.PAID,
        status: 'paid',
      },
    });
  }

  private async syncRelatedUserServicesAfterFailedPayment(
    payment: PaymentRecord,
    nextStatus: string,
  ) {
    const serviceIds = resolvePaymentServiceIds(payment);

    if (serviceIds.length === 0) {
      return;
    }

    const cartItemIds = paymentNotes(payment.notes).cart_item_ids;
    const nextServiceStatus =
      Array.isArray(cartItemIds) && cartItemIds.length > 0
        ? 'in_cart'
        : USER_SERVICE_PAYMENT_PENDING_STATUS;

    await this.prisma.userService.updateMany({
      where: {
        id: { in: serviceIds },
        userId: payment.userId,
        paymentStatus: {
          notIn: getPaidPaymentStatusValues(),
        },
      },
      data: {
        paymentStatus: nextStatus,
        status: nextServiceStatus,
      },
    });
  }

  private buildPaymentVerificationResponse(payment: PaymentRecord) {
    return {
      invoice_unique_id: payment.invoiceUniqueId,
      order_unique_id: payment.orderUniqueId,
      payment_id: payment.id,
      service_ids: resolvePaymentServiceIds(payment).map(String),
      success: true,
    };
  }

  private queuePaymentSuccessNotification(payment: PaymentRecord) {
    void this.sendPaymentSuccessNotification(payment).catch(() => {
      this.logger.error({ event: 'payment_followup_failed' });
    });
  }

  private async sendPaymentSuccessNotification(payment: PaymentRecord) {
    const user = payment?.user;

    if (!user) {
      return;
    }

    const relatedServices = await this.resolveRelatedUserServices(payment);
    const serviceName = this.buildPurchasedServicesLabel(relatedServices);
    let invoiceAttachment:
      | {
          content: Buffer;
          contentType: string;
          filename: string;
        }
      | undefined;

    try {
      const invoicePdf = await this.generateInvoicePdfForPayment(payment);

      invoiceAttachment = {
        content: invoicePdf,
        contentType: 'application/pdf',
        filename: `invoice_${payment.invoiceUniqueId ?? payment.id}.pdf`,
      };
    } catch {
      this.logger.warn({ event: 'payment_invoice_generation_failed' });
    }

    try {
      await this.notificationService.sendPaymentSuccessNotification(
        user,
        {
          amount: Number(payment.amount || 0),
          orderUniqueId: payment.orderUniqueId,
          invoiceUniqueId: payment.invoiceUniqueId,
        },
        serviceName,
        invoiceAttachment ? { attachments: [invoiceAttachment] } : {},
      );
    } catch {
      this.logger.error({ event: 'payment_notification_failed' });
    }
  }

  async myOrders(userId: number): Promise<PaymentOrderResource[]> {
    const payments = await this.prisma.payment.findMany({
      where: {
        OR: [
          {
            paymentProviderTransactionId: {
              not: null,
            },
          },
          {
            paymentStatus: {
              notIn: getActivePaymentStatusValues(),
            },
          },
          {
            status: {
              notIn: getActivePaymentStatusValues(),
            },
          },
        ],
        userId,
      },
      include: { userService: { include: { service: true } } },
      orderBy: { createdAt: 'desc' },
    });

    const allServiceIds = [
      ...new Set(
        payments.flatMap((payment) => resolvePaymentServiceIds(payment)),
      ),
    ];

    const relatedServices =
      allServiceIds.length > 0
        ? await this.prisma.userService.findMany({
            where: { id: { in: allServiceIds }, userId },
            include: { service: true },
          })
        : [];

    const servicesById = new Map(
      relatedServices.map((service) => [service.id, service]),
    );

    return payments.map((payment) =>
      this.toPaymentOrderResource(payment, servicesById),
    );
  }

  async downloadInvoice(userId: number, paymentId: number): Promise<Buffer> {
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, userId },
      include: { userService: { include: { service: true } }, user: true },
    });

    if (!payment) {
      throw new NotFoundException('Payment not found');
    }

    if (!this.isPaymentSettled(payment)) {
      throw new BadRequestException(
        'Invoice is available only for paid payments',
      );
    }

    return this.generateInvoicePdfForPayment(payment);
  }

  private async generateInvoicePdfForPayment(payment: PaymentRecord) {
    const context = await this.buildInvoiceContext(payment);
    return this.pdfService.generatePdf('invoice', context);
  }

  private async buildInvoiceContext(payment: PaymentRecord) {
    const orderedServices = await this.resolveRelatedUserServices(payment);

    const services =
      orderedServices.length > 0
        ? orderedServices.map((service, index) => {
            const totals = this.calculateTotals(service.amount);

            return {
              index: index + 1,
              name: service.service?.name || 'Service',
              plan: textValue(jsonObject(service.formData).pricing_plan) || '',
              basePrice: totals.baseAmount,
              gstAmount: totals.gstAmount,
              totalAmount: totals.grandTotal,
            };
          })
        : [
            {
              index: 1,
              name: 'Service Purchase',
              plan: '',
              ...this.calculateTotals(payment.amount),
            },
          ].map((item) => ({
            index: item.index,
            name: item.name,
            plan: item.plan,
            basePrice: item.baseAmount,
            gstAmount: item.gstAmount,
            totalAmount: item.grandTotal,
          }));

    const baseAmount = services.reduce((acc, s) => acc + s.basePrice, 0);
    const gstAmount = services.reduce((acc, s) => acc + s.gstAmount, 0);
    const grandTotal = services.reduce((acc, s) => acc + s.totalAmount, 0);

    const context = {
      company: {
        name: 'FINTAXHUB INDIA PRIVATE LIMITED',
        displayName: 'DoorstepFilings',
        addressLine1: 'A/639, Sun WestBank',
        addressLine2:
          'Nr. Shiv Cinema, Ashram Road, Navrangpura, Ahmedabad - 380009',
        email: 'support@doorstepfilings.com',
        phone: '+91 9898 196 396',
        gstin: '24AAGCF9541C1ZT',
      },
      isPaid: this.isPaymentSettled(payment),
      invoiceId: payment.invoiceUniqueId,
      orderId: payment.orderUniqueId,
      date: (payment.createdAt
        ? new Date(payment.createdAt)
        : new Date()
      ).toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }),
      user: {
        name: payment.user?.name || 'Customer',
        email: payment.user?.email || '',
        phone: payment.user?.mobileNumber || '',
        address: payment.user?.address || '',
      },
      payment: {
        provider: payment.paymentProvider || 'N/A',
        providerOrderId: payment.paymentProviderOrderId || 'N/A',
        transactionId: payment.paymentProviderTransactionId || 'N/A',
        status: payment.status ? payment.status.toUpperCase() : 'UNKNOWN',
      },
      services,
      totals: {
        baseAmount,
        gstAmount,
        grandTotal,
      },
    };
    return context;
  }

  private isPaymentSettled(payment: PaymentRecord) {
    return isSettledPaymentRecord(payment);
  }

  private async resolveRelatedUserServices(payment: PaymentRecord) {
    const relatedServiceIds = resolvePaymentServiceIds(payment);
    const relatedServices =
      relatedServiceIds.length > 0
        ? await this.prisma.userService.findMany({
            where: { id: { in: relatedServiceIds }, userId: payment.userId },
            include: { service: true },
          })
        : [];
    const relatedServicesById = new Map(
      relatedServices.map((service) => [service.id, service]),
    );

    return relatedServiceIds
      .map((serviceId) => {
        if (
          payment.userService &&
          payment.userService.id === serviceId &&
          payment.userService.userId === payment.userId &&
          payment.userService.service
        ) {
          return payment.userService;
        }

        return relatedServicesById.get(serviceId) ?? null;
      })
      .filter((service): service is RelatedService => service !== null);
  }

  private buildPurchasedServicesLabel(services: RelatedService[]) {
    const serviceNames = services
      .map((service) => service.service?.name?.trim())
      .filter((name): name is string => Boolean(name));

    if (serviceNames.length === 0) {
      return 'Service Purchase';
    }

    if (serviceNames.length === 1) {
      return serviceNames[0];
    }

    if (serviceNames.length === 2) {
      return `${serviceNames[0]} and ${serviceNames[1]}`;
    }

    return `${serviceNames[0]} and ${serviceNames.length - 1} more services`;
  }

  private toPaymentOrderResource(
    payment: PaymentRecord,
    servicesById: Map<number, RelatedService>,
  ): PaymentOrderResource {
    const services = resolvePaymentServiceIds(payment)
      .map((serviceId) => {
        if (
          payment.userService &&
          payment.userService.id === serviceId &&
          payment.userService.userId === payment.userId &&
          payment.userService.service
        ) {
          return payment.userService;
        }

        return servicesById.get(serviceId) ?? null;
      })
      .filter((service): service is RelatedService => service !== null);

    const subtotalFromServices = services.reduce(
      (sum, service) => sum + Number(service.amount || 0),
      0,
    );
    const amount = Number(payment.amount || 0);
    const subtotal = Number(
      (subtotalFromServices > 0
        ? subtotalFromServices
        : amount / (1 + PaymentService.GST_RATE)
      ).toFixed(2),
    );
    const gstAmount = Number((amount - subtotal).toFixed(2));

    return {
      amount,
      created_at: payment.createdAt,
      currency: payment.currency,
      gst_amount: gstAmount,
      id: payment.id,
      invoice_available:
        this.isPaymentSettled(payment) && Boolean(payment.invoiceUniqueId),
      invoice_unique_id: payment.invoiceUniqueId,
      items: services.map((service) => ({
        application_unique_id: service.applicationUniqueId,
        id: service.id,
        name: service.service?.name || 'Service',
        price: Number(service.amount || service.service?.price || 0),
        service_id: service.serviceId,
        status: service.status,
      })),
      order_unique_id: payment.orderUniqueId,
      payment_provider: payment.paymentProvider,
      payment_provider_order_id: payment.paymentProviderOrderId,
      payment_provider_transaction_id: payment.paymentProviderTransactionId,
      payment_status: normalizePaymentStatus(payment.paymentStatus),
      status: normalizePaymentStatus(payment.status),
      subtotal,
    };
  }
}
