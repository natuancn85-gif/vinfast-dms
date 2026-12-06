import { Module } from '@nestjs/common';
import { DbModule } from './db.provider.js';

@Module({ imports: [DbModule] })
export class AppModule {}
