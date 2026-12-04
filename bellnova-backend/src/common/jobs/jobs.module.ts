import { Global, Module } from '@nestjs/common';
import { JobRunner } from './job-runner';

/** Scheduled-job support shared by every module (ADR-007). */
@Global()
@Module({ providers: [JobRunner], exports: [JobRunner] })
export class JobsModule {}
