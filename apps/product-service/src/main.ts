import 'reflect-metadata';
import { resolve } from 'path';
import { config } from 'dotenv';

// Explicit deployment/test settings take precedence; a root .env must never redirect an isolated run.
config({ path: process.env.JOURNEYAX_ENV_FILE || resolve(__dirname, '../../../.env'), override: false });

import { ProductController } from './product.controller';
import { NestFactory } from '@nestjs/core';
import * as bodyParser from 'body-parser';
import { ProductModule } from './product.module';

async function bootstrap() {
  const app = await NestFactory.create(ProductModule, { bodyParser: false });
  // Image endpoints (e.g. virtual try-on) accept base64 data URLs, which easily
  // exceed Nest's default 100kb JSON limit. Use the same 10mb ceiling the
  // gateway and agent already run with.
  app.use(bodyParser.json({ limit: '10mb' }));
  app.use(bodyParser.urlencoded({ extended: true, limit: '10mb' }));
  app.enableCors();
  const port = process.env.PORT || process.env.PRODUCT_SERVICE_PORT || 8083;
  // Cloud Run and Docker probe the service directly without a tenant or API prefix.
  app.getHttpAdapter().get('/health', (_req, res) => res.json(app.get(ProductController).health()));
  await app.listen(port);
  // Image-generation calls can run long; Node's default 5-min requestTimeout
  // would cut them off mid-flight. Ordinary requests are unaffected.
  const server = app.getHttpServer();
  server.requestTimeout = 900_000;   // 15 min
  server.headersTimeout = 905_000;
  console.log(`[Product Service] Running on HTTP port ${port}`);
}
bootstrap();
