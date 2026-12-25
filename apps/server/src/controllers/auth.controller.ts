import type { AuthResponse } from '@krikbuzz/shared';
import type { Request, Response } from 'express';
import { login, signup } from '../services/auth.service';

export async function signupController(
  req: Request,
  res: Response<AuthResponse>,
): Promise<void> {
  const result = await signup(req.body);
  res.status(201).json(result);
}

export async function loginController(
  req: Request,
  res: Response<AuthResponse>,
): Promise<void> {
  const result = await login(req.body);
  res.status(200).json(result);
}
