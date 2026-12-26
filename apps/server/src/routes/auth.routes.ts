import { Router } from 'express';
import {
  loginController,
  signupController,
} from '../controllers/auth.controller';
import {
  authLoginRateLimiter,
  authSignupRateLimiter,
} from '../middleware/rateLimit';

const authRouter = Router();

authRouter.post('/signup', authSignupRateLimiter, signupController);
authRouter.post('/login', authLoginRateLimiter, loginController);

export { authRouter };
