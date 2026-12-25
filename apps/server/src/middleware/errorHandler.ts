import type { NextFunction, Request, Response } from 'express';
import type { ApiErrorResponse } from '@krikbuzz/shared';
import { logger } from '../config/logger';
import { AppError } from '../utils/AppError';

interface ExpressBodyParserError extends SyntaxError {
  status?: number;
  type?: string;
}

function isMalformedJsonError(err: unknown): err is ExpressBodyParserError {
  if (!(err instanceof SyntaxError)) {
    return false;
  }
  const parserErr = err as ExpressBodyParserError;
  return parserErr.type === 'entity.parse.failed' || parserErr.status === 400;
}

function isPayloadTooLargeError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const record = err as { type?: unknown; status?: unknown };
  return record.type === 'entity.too.large' || record.status === 413;
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response<ApiErrorResponse>,
  _next: NextFunction,
): void {
  // Reference _next explicitly so lint rules stay clean while keeping Express's 4-arg error signature.
  void _next;

  if (isMalformedJsonError(err)) {
    res.status(400).json({
      error: {
        code: 'INVALID_JSON',
        message: 'Malformed JSON in request body',
      },
    });
    return;
  }

  if (isPayloadTooLargeError(err)) {
    res.status(413).json({
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Request payload exceeds size limit',
      },
    });
    return;
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
      },
    });
    return;
  }

  logger.error(
    {
      err: err instanceof Error ? { name: err.name, message: err.message } : err,
      method: req.method,
      path: req.path,
    },
    'Unhandled server error',
  );

  res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal error occurred',
    },
  });
}
