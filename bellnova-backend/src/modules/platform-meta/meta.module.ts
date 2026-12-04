import { Module } from '@nestjs/common';
import { MetaController } from './meta.controller';

/** Environment metadata for client badges (Admin console shell). */
@Module({ controllers: [MetaController] })
export class MetaModule {}
