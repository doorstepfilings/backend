import { Global, Injectable, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { SharedModule } from '../../shared/shared.module';
import { PrismaService } from '../../shared/database/prisma.service';
import { PdfService } from '../../shared/pdf/pdf.service';
import { CommunicationModule } from '../communication/communication.module';
import { OperationsModule } from '../operations/operations.module';
import { PaymentService as LegacyPaymentService } from '../operations/application/payment.service';
import { PaymentService } from './public-api';
import { UserOrdersController } from './presentation/http/user-orders.controller';

jest.mock('@nestjs-modules/mailer/adapters/handlebars.adapter', () => ({
  HandlebarsAdapter: class {},
}));

@Global()
@Module({
  providers: [
    { provide: PrismaService, useValue: {} },
    { provide: PdfService, useValue: {} },
    { provide: ConfigService, useValue: { get: () => undefined } },
  ],
  exports: [PrismaService, PdfService, ConfigService],
})
class SyntheticSharedModule {}

@Module({})
class SyntheticCommunicationModule {}

@Injectable()
class OperationsConsumer {
  constructor(readonly payments: PaymentService) {}
}

describe('Payments module compatibility', () => {
  it('re-exports one payment provider through OperationsModule to its consumers', async () => {
    const payments = { myOrders: jest.fn().mockResolvedValue([]) };
    const module = await Test.createTestingModule({
      imports: [OperationsModule],
      providers: [OperationsConsumer],
    })
      .overrideModule(SharedModule)
      .useModule(SyntheticSharedModule)
      .overrideModule(CommunicationModule)
      .useModule(SyntheticCommunicationModule)
      .overrideProvider(PaymentService)
      .useValue(payments)
      .compile();

    try {
      expect(LegacyPaymentService).toBe(PaymentService);
      expect(module.get(OperationsConsumer).payments).toBe(payments);
      await module.get(UserOrdersController).getMyOrders({ userId: 17 });
      expect(payments.myOrders).toHaveBeenCalledWith(17);
    } finally {
      await module.close();
    }
  });
});
