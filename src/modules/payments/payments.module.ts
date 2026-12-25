import { Module } from '@nestjs/common';
import { SharedModule } from '../../shared/shared.module';
import { CommunicationModule } from '../communication/communication.module';
import { PaymentService } from './application/payment.service';
import { PaymentController } from './presentation/http/payment.controller';
import { PaymentWebhookController } from './presentation/http/payment-webhook.controller';
import { UserOrdersController } from './presentation/http/user-orders.controller';

@Module({
  imports: [SharedModule, CommunicationModule],
  controllers: [
    PaymentController,
    PaymentWebhookController,
    UserOrdersController,
  ],
  providers: [PaymentService],
  exports: [PaymentService],
})
export class PaymentsModule {}
