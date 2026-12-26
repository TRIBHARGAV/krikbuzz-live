import { Router } from 'express';
import { getHealth, getSimulatorHealth } from '../controllers/health.controller';

const healthRouter = Router();

healthRouter.get('/', getHealth);
healthRouter.get('/simulator', getSimulatorHealth);

export { healthRouter };
