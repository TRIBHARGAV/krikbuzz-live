import http from 'node:http';
import { app } from './app';
import { allowedOrigins, env } from './config/env';
import { logger } from './config/logger';
import { closeDbPool, isDatabaseConfigured } from './db/client';
import {
  enqueueBallCommentary,
  setOnCommentaryGeneratedListener,
  startCommentaryRetryWorker,
  stopCommentaryRetryWorker,
} from './ai/commentary.service';
import { setOnChatMessageListener } from './services/chat.service';
import { getMatchReplayDeliveries } from './services/deliveryReplay.service';
import { setOnOverScoredListener } from './services/prediction.service';
import { demoBallSimulator } from './simulator/ballSimulator';
import { createWebSocketHub } from './websocket/wsHub';

/**
 * Create the Node.js HTTP server explicitly and attach the native `ws`
 * WebSocket hub onto `/ws` on the same HTTP port.
 */
const server = http.createServer(app);
const wsHub = createWebSocketHub({
  allowedOrigins,
  replayFetcher: (matchId, lastSeq) => getMatchReplayDeliveries(matchId, lastSeq),
}).attach(server);

// Broadcast deliveries only after BallSimulator confirms PostgreSQL commit,
// then kick off asynchronous AI ball commentary without blocking live delivery.
demoBallSimulator.setOnDelivery((result) => {
  wsHub.broadcastBallDelivery(result);
  enqueueBallCommentary(result);
});

// Broadcast AI commentary once persisted to ai_commentary.
setOnCommentaryGeneratedListener((record) => {
  wsHub.broadcastBallCommentary(record);
});

// Broadcast prediction scoring & leaderboard updates only after scoring commits.
setOnOverScoredListener((result) => {
  wsHub.broadcastPredictionOverScored(result);
});

// Broadcast approved chat messages only after PostgreSQL persistence succeeds.
setOnChatMessageListener((message) => {
  wsHub.broadcastChatMessage(message);
});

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

  // Close active WebSocket connections first so server.close() completes promptly.
  void wsHub
    .close()
    .catch((wsErr) => {
      logger.error({ err: wsErr }, 'Error while closing WebSocket hub');
    })
    .finally(() => {
      server.close((err) => {
        clearTimeout(forceExitTimer);
        if (err) {
          logger.error({ err }, 'Error while closing HTTP server');
          process.exit(1);
        }
        void demoBallSimulator
          .stop()
          .then(() => {
            stopCommentaryRetryWorker();
            return closeDbPool();
          })
          .then(() => {
            logger.info('HTTP server closed cleanly');
            process.exit(0);
          })
          .catch((poolErr) => {
            logger.error(
              { err: poolErr },
              'Error while closing simulator or PostgreSQL pool',
            );
            process.exit(1);
          });
      });
    });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

server.listen(env.PORT, '0.0.0.0', () => {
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
      startCommentaryRetryWorker('demo');
      void demoBallSimulator.start().catch((err) => {
        logger.error(
          { err: err instanceof Error ? err.message : err },
          'Failed to auto-start demo ball simulator',
        );
      });
    }
  }
});
