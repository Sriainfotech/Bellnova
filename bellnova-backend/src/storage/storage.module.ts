import { Global, Module } from '@nestjs/common';
import { StorageService } from './storage.service';

/** S3-compatible private object storage for evidence files. */
@Global()
@Module({
  providers: [StorageService],
  exports: [StorageService],
})
export class StorageModule {}
