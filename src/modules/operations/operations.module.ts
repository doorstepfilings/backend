import { Module } from '@nestjs/common';
import { CartService } from './application/cart.service';
import { UserServicesService } from './application/user-services.service';
import { SlotsService } from './application/slots.service';
import { CartController } from './presentation/http/cart.controller';
import { UserServicesController } from './presentation/http/user-services.controller';
import { SlotsController } from './presentation/http/slots.controller';
import { PaymentsModule } from '../payments/public-api';
import { DocumentUploadService } from './application/document-upload.service';
import { PrivateServiceDocumentController } from './presentation/http/private-service-document.controller';

@Module({
  imports: [PaymentsModule],
  controllers: [
    CartController,
    UserServicesController,
    SlotsController,
    PrivateServiceDocumentController,
  ],
  providers: [
    CartService,
    UserServicesService,
    SlotsService,
    DocumentUploadService,
  ],
  exports: [
    CartService,
    UserServicesService,
    SlotsService,
    PaymentsModule,
    DocumentUploadService,
  ],
})
export class OperationsModule {}
