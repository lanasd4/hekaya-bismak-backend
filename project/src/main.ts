import 'dotenv/config';
import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { join } from 'path';
import { AppModule } from './app.module';
import { SUMMARIES } from './common/docs/summaries';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';

async function bootstrap() {
  // Render tells the service its real address: it wins over a hand-typed value, and is used for story links / QR codes
  if (process.env.RENDER_EXTERNAL_URL) {
    process.env.PUBLIC_API_URL = process.env.RENDER_EXTERNAL_URL;
    process.env.PUBLIC_BASE_URL ||= process.env.RENDER_EXTERNAL_URL;
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true }); // rawBody: payment webhook signature

  // Needed so the Throttler sees the real client IP behind a proxy / load balancer
  app.set('trust proxy', 1);

  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.enableCors({ origin: process.env.CORS_ORIGINS ? process.env.CORS_ORIGINS.split(',') : true });
  app.enableShutdownHooks();

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  // Uniform response/error envelopes for the frontend teams
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new ResponseInterceptor());

  // Private files (story audio, covers) are only served through authorized controller endpoints
  // (owner, share link or QR token), never as public static files.
  app.use(['/uploads/audio', '/uploads/covers', '/uploads/avatars'], (_req, res) => {
    res.status(403).json({
      success: false,
      statusCode: 403,
      error: 'Forbidden',
      message: 'This file is private. Use the authorized story endpoint.',
    });
  });

  // Public static files (narrator voice samples, music previews)
  app.useStaticAssets(join(process.cwd(), 'uploads'), { prefix: '/uploads' });

  // API documentation: http://localhost:3000/docs  (disable in production with SWAGGER_ENABLED=false)
  if (process.env.SWAGGER_ENABLED !== 'false') {
    const config = new DocumentBuilder()
      .setTitle('Hekaya Bismak API')
      .setDescription(
        [
          'Personalized audio stories for children ("A Story With Your Name").',
          '',
          ...(process.env.NODE_ENV === 'production'
            ? ['**Quick start:** `POST /auth/login`, copy the `accessToken`, press **Authorize** and paste it. Ask the backend team for a test account.', '']
            : [
              '**Quick start:** `POST /auth/login` with a demo account, copy the `accessToken`, press **Authorize** and paste it. Done.',
              '',
              '| Account | Password |',
              '|---|---|',
              '| parent@hekaya.local | Parent@12345 |',
              '| editor@hekaya.local | Editor@12345 |',
              '| narrator1@hekaya.local | Narrator@12345 |',
              '| school@hekaya.local | School@12345 |',
              '| admin@hekaya.local | Admin@12345 |',
              '',
              ]),
          '* Success: `{ success: true, data, meta? }`. Error: `{ success: false, statusCode, error, message, details? }`.',
          '* Access token lives 15 minutes; renew with `POST /auth/refresh` (the refresh token is SINGLE-USE: store the new pair).',
          '* Money values are decimal strings (e.g. "9.9").',
          '* Unknown fields in a request body are rejected with 400.',
          '* Password reset: `POST /auth/forgot-password`, open the e-mail in Mailpit (http://localhost:8025), then `POST /auth/reset-password`.',
        ].join('\n'),
      )
      .setVersion('1.0')
      .addServer(process.env.PUBLIC_API_URL || `http://localhost:${process.env.PORT ?? 3000}`)
      .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
      .addApiKey({ type: 'apiKey', name: 'x-automation-key', in: 'header', description: 'Service key of the automation (n8n)' }, 'automation')
      .build();
    const document = SwaggerModule.createDocument(app, config);
    // one human-readable summary per endpoint (single source of truth: src/common/docs/summaries.ts)
    for (const [path, item] of Object.entries(document.paths)) {
      for (const [method, op] of Object.entries(item as Record<string, any>)) {
        const text = SUMMARIES[`${method.toUpperCase()} ${path}`];
        if (text && op && typeof op === 'object' && !op.summary) op.summary = text;
      }
    }
    SwaggerModule.setup('docs', app, document, {
      customSiteTitle: 'Hekaya Bismak API',
      jsonDocumentUrl: 'docs-json', // the raw OpenAPI file: import it into Postman / Insomnia
      swaggerOptions: { persistAuthorization: true, displayRequestDuration: true, docExpansion: 'none', tagsSorter: 'alpha' },
    });
  }

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  console.log(`Hekaya Bismak API running on http://localhost:${port}  (docs: /docs)`);
}
bootstrap();
