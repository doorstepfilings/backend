import { Module } from '@nestjs/common';
import { MediaController } from './presentation/http/media.controller';
import { MediaService } from './application/media.service';

@Module({
  controllers: [MediaController],
  providers: [MediaService],
  exports: [MediaService], // Other modules can inject MediaService
})
export class MediaModule {}
