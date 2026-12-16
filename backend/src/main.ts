import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { AppConfig } from './config/app-config';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: false });
  configureApp(app);
  const config = app.get(AppConfig);
  await app.listen(config.port);
  const logger = new Logger('Bootstrap');
  logger.log(`FreelancePilot API on http://localhost:${config.port}/api (docs: /api/docs)`);
  logger.log(`AI service: ${config.aiServiceUrl}${config.aiServiceKey ? '' : ' (no AI_SERVICE_KEY set)'}`);
}

bootstrap().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
