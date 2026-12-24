import 'reflect-metadata';
import { resolve } from 'path';
import { config } from 'dotenv';

// Load env vars from monorepo root .env (including TEST_MONGODB_URI)
config({ path: process.env.JOURNEYAX_ENV_FILE || resolve(__dirname, '../../../.env') });

import { ProjectController } from './project.controller';
import { NestFactory } from '@nestjs/core';
import { ProjectModule } from './project.module';

async function bootstrap() {
  const app = await NestFactory.create(ProjectModule);
  app.getHttpAdapter().getInstance().disable('x-powered-by');
  app.enableCors();
  const port = process.env.PORT || process.env.PROJECT_SERVICE_PORT || 8082;
  // Cloud Run and Docker probe the service directly without a tenant or API prefix.
  app.getHttpAdapter().get('/health', (_req, res) => res.json(app.get(ProjectController).health()));
  await app.listen(port);
  console.log(`[Project Service] Running on HTTP port ${port}`);
}
bootstrap();
