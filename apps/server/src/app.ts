import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { allowedOrigins } from './config/env';
import { errorHandler } from './middleware/errorHandler';
import { notFoundHandler } from './middleware/notFound';
import { apiRouter } from './routes';
import { AppError } from './utils/AppError';

/**
 * Creates and configures the Express application without binding a network port,
 * allowing Supertest integration tests to import `app` directly.
 */
export function createApp(): Express {
  const app = express();

  // Trust the first reverse-proxy hop (Render, Railway, Fly.io, Nginx, ALB)
  // so req.ip and rate limiters use the real client IP from X-Forwarded-For.
  app.set('trust proxy', 1);

  // Security headers (allow cross-origin API reads from separate Vercel frontend origin)
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  // Explicit CORS origin allowlist (server-to-server / proxy requests without Origin are permitted)
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(
          new AppError(
            403,
            'CORS_ORIGIN_DENIED',
            'Origin is not permitted by CORS policy',
          ),
        );
      },
      credentials: true,
    }),
  );

  // Parse JSON payloads with a conservative size limit for API safety
  app.use(express.json({ limit: '100kb' }));

  // Mount API routes
  app.use('/api', apiRouter);

  // 404 and centralized error handling
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export const app = createApp();
export default app;
