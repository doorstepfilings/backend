import { Module } from '@nestjs/common';
import { SelfItrController } from './presentation/http/self-itr.controller';
import { SelfItrService } from './application/self-itr.service';
import { SelfItrPrivateStorage } from './infrastructure/storage/private-storage.service';
import { SelfItrAccountantController } from './presentation/http/self-itr-accountant.controller';
import { SelfItrHistoryController } from './presentation/http/self-itr-history.controller';

@Module({
  controllers: [
    SelfItrController,
    SelfItrAccountantController,
    SelfItrHistoryController,
  ],
  providers: [SelfItrService, SelfItrPrivateStorage],
  exports: [SelfItrService],
})
export class SelfItrModule {}
