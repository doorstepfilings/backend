import type { User, UserService, Service } from '@prisma/client';

type RegionalManagerRecord = Pick<
  User,
  'id' | 'name' | 'email' | 'mobileNumber' | 'rmUniqueId'
>;
type AccountantRecord = Pick<
  User,
  'id' | 'name' | 'email' | 'mobileNumber' | 'accountantUniqueId'
>;
export type UserServiceSummaryRecord = Pick<
  UserService,
  'id' | 'status' | 'applicationUniqueId' | 'updatedAt'
> & { service?: Pick<Service, 'id' | 'name'> | null };
export type UserResourceRecord = Omit<User, 'password'> & {
  regionalManager?: RegionalManagerRecord | null;
  accountant?: AccountantRecord | null;
  services?: UserServiceSummaryRecord[];
};

export function toUserResource(user: UserResourceRecord) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    mobile_number: user.mobileNumber,
    referral_code: user.referralCode,
    rm_id: user.rmId,
    accountant_id: user.accountantId,
    role: user.role,
    rm_unique_id: user.rmUniqueId,
    accountant_unique_id: user.accountantUniqueId,
    is_mobile_verified: user.isMobileVerified,
    address: user.address,
    city: user.city,
    state: user.state,
    pincode: user.pincode,
    created_at: user.createdAt,
    updated_at: user.updatedAt,
    regional_manager: user.regionalManager
      ? {
          id: user.regionalManager.id,
          name: user.regionalManager.name,
          email: user.regionalManager.email,
          mobile_number: user.regionalManager.mobileNumber,
          rm_unique_id: user.regionalManager.rmUniqueId,
        }
      : null,
    accountant: user.accountant
      ? {
          id: user.accountant.id,
          name: user.accountant.name,
          email: user.accountant.email,
          mobile_number: user.accountant.mobileNumber,
          accountant_unique_id: user.accountant.accountantUniqueId,
        }
      : null,
    services:
      user.services?.map((s) => ({
        id: s.id,
        status: s.status,
        application_unique_id: s.applicationUniqueId,
        updated_at: s.updatedAt,
        service: s.service
          ? {
              id: s.service.id,
              name: s.service.name,
            }
          : null,
      })) || [],
  };
}

// Preserve the existing camelCase backoffice API while excluding authentication secrets.
export function withoutPassword<T extends { password?: string }>(
  user: T,
): Omit<T, 'password'> {
  const { password, ...publicRecord } = user;
  void password;
  return publicRecord;
}
