import { Module } from '@nestjs/common';
import { SelfItrController } from './self-itr.controller';
import { SelfItrService } from './self-itr.service';
import { SelfItrPrivateStorage } from './private-storage.service';
import { SelfItrAccountantController } from './self-itr-accountant.controller';
import { SelfItrHistoryController } from './self-itr-history.controller';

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
