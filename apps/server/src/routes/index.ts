import { Router } from 'express';
import { authRouter } from './auth.routes';
import { chatRouter } from './chat.routes';
import { healthRouter } from './health.routes';
import { matchRouter } from './match.routes';
import { predictionRouter } from './prediction.routes';

const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use('/auth', authRouter);
apiRouter.use('/chat', chatRouter);
apiRouter.use('/matches', matchRouter);
apiRouter.use('/predictions', predictionRouter);

export { apiRouter };
