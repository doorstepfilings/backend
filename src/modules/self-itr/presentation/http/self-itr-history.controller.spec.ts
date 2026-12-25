import { ForbiddenException } from '@nestjs/common';
import { SelfItrHistoryController } from './self-itr-history.controller';
import { SelfItrService } from '../../application/self-itr.service';

describe('Self ITR profile history', () => {
  const findMany = jest.fn().mockResolvedValue([]);
  const service = new SelfItrService(
    { selfItrCase: { findMany } } as never,
    {} as never,
  );
  const controller = new SelfItrHistoryController(service);
  beforeEach(() => findMany.mockClear());

  it('scopes an accountant to both case assignment and the current client assignment', async () => {
    await controller.profile({ user: { id: 7, role: 'accountant' } }, 33);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { ownerId: 33, accountantId: 7, owner: { accountantId: 7 } },
        select: {
          id: true,
          financialYear: true,
          assessmentYear: true,
          status: true,
          version: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
    );
  });

  it('limits the exact admin role to a selected profile', async () => {
    await controller.profile({ user: { id: 4, role: 'super_admin' } }, 33);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { ownerId: 33 } }),
    );
  });

  it.each(['user', 'regional_manager', 'not_super_admin', undefined])(
    'rejects %s before querying',
    async (role) => {
      await expect(
        controller.profile({ user: { id: 7, role } }, 33),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(findMany).not.toHaveBeenCalled();
    },
  );
});
