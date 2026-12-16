import { BadRequestException, INestApplication, ValidationError, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { json } from 'express';
import helmet from 'helmet';
import { AppConfig } from './config/app-config';

/** Body limit of `POST /api/import/*` (950,000 characters of CSV, at up to ~4 bytes each as JSON). */
export const IMPORT_BODY_LIMIT = '4mb';

function flatten(errors: ValidationError[], prefix = ''): string[] {
  return errors.flatMap((e) => {
    const path = prefix ? `${prefix}.${e.property}` : e.property;
    const own = Object.values(e.constraints ?? {}).map((msg) => (prefix ? `${path}: ${msg}` : msg));
    return [...own, ...flatten(e.children ?? [], path)];
  });
}

/** Everything main.ts and the e2e tests share: prefix, security headers, CORS, validation, docs. */
export function configureApp(app: INestApplication): INestApplication {
  const config = app.get(AppConfig);
  const express = app as NestExpressApplication;
  express.disable('x-powered-by');
  // 'loopback' by default; behind a reverse proxy in another container use e.g. TRUST_PROXY=uniquelocal.
  express.set('trust proxy', /^\d+$/.test(config.trustProxy) ? Number(config.trustProxy) : config.trustProxy);
  // CSV import sends up to 950,000 characters as JSON text: non-ASCII letters take 2-3 bytes in
  // UTF-8 and quotes/line breaks are escaped, so a file within the documented limit can be well
  // over 1 MB on the wire. The import routes get their own, larger parser (registered first, so the
  // global one below skips bodies it has already read); the services still check the 950k limit.
  express.use('/api/import', json({ limit: IMPORT_BODY_LIMIT }));
  // Knowledge documents can be up to 200k characters.
  express.useBodyParser('json', { limit: '1mb' });
  express.useBodyParser('urlencoded', { extended: true, limit: '1mb' });

  app.setGlobalPrefix('api');
  app.use(
    helmet({
      // Swagger UI needs inline scripts/styles; the API itself only returns JSON / SSE.
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'same-site' },
    }),
  );
  // API responses carry private business data: never let a browser or proxy cache them.
  // (Handlers that stream, such as the AI chat, still set their own Cache-Control.)
  app.use((_req: unknown, res: { setHeader(name: string, value: string): void }, next: () => void) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.enableCors({
    origin: config.corsOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'Accept'],
    maxAge: 600,
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: (errors) => new BadRequestException(flatten(errors)),
    }),
  );

  const doc = new DocumentBuilder()
    .setTitle('FreelancePilot API')
    .setDescription('Tasks, prospect pipeline, time tracking, knowledge base and the AI copilot proxy.')
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('api/docs', app, () => SwaggerModule.createDocument(app, doc), {
    swaggerOptions: { persistAuthorization: true },
  });
  app.enableShutdownHooks();
  return app;
}
