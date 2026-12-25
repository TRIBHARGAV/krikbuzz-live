import http from 'node:http';
import { app } from './app';
import { allowedOrigins, env } from './config/env';
import { logger } from './config/logger';
import { closeDbPool, isDatabaseConfigured } from './db/client';
import { demoBallSimulator } from './simulator/ballSimulator';

/**
 * Create the Node.js HTTP server explicitly so future modules can attach
 * native `ws` WebSocket upgrade handling (`server.on('upgrade', ...)`)
 * onto the same HTTP port without changing the server lifecycle.
 */
const server = http.createServer(app);

let isShuttingDown = false;

function shutdown(signal: NodeJS.Signals): void {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  logger.info({ signal }, 'Graceful shutdown initiated');

  // Force exit if keep-alive sockets fail to close within 10 seconds
  const forceExitTimer = setTimeout(() => {
    logger.warn('Forcing server exit after shutdown timeout');
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  server.close((err) => {
    clearTimeout(forceExitTimer);
    if (err) {
      logger.error({ err }, 'Error while closing HTTP server');
      process.exit(1);
    }
    void demoBallSimulator
      .stop()
      .then(() => closeDbPool())
      .then(() => {
        logger.info('HTTP server closed cleanly');
        process.exit(0);
      })
      .catch((poolErr) => {
        logger.error({ err: poolErr }, 'Error while closing simulator or PostgreSQL pool');
        process.exit(1);
      });
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

server.listen(env.PORT, () => {
  const authConfigured = Boolean(env.JWT_SECRET);
  if (!authConfigured) {
    logger.warn(
      'JWT_SECRET is not configured — authentication endpoints will return 503 until JWT_SECRET is set in .env',
    );
  }

  logger.info(
    {
      port: env.PORT,
      nodeEnv: env.NODE_ENV,
      allowedOrigins,
      databaseConfigured: isDatabaseConfigured(),
      authConfigured,
      simulatorAutoStart: env.SIMULATOR_AUTO_START === 'true',
      websocketReady: true,
    },
    'Krikbuzz Live API server listening',
  );

  // Simulator never starts automatically unless SIMULATOR_AUTO_START=true is explicitly set.
  if (env.SIMULATOR_AUTO_START === 'true') {
    if (!isDatabaseConfigured()) {
      logger.warn('SIMULATOR_AUTO_START=true ignored because DATABASE_URL is not configured');
    } else {
      void demoBallSimulator.start().catch((err) => {
        logger.error(
          { err: err instanceof Error ? err.message : err },
          'Failed to auto-start demo ball simulator',
        );
      });
    }
  }
});
