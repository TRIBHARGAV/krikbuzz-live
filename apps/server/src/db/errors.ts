import { AppError } from '../utils/AppError';

export class DatabaseNotConfiguredError extends AppError {
  constructor(
    message = 'PostgreSQL database is not configured. Set DATABASE_URL in your environment.',
  ) {
    super(503, 'DATABASE_NOT_CONFIGURED', message);
    this.name = 'DatabaseNotConfiguredError';
  }
}

export class DatabaseConflictError extends AppError {
  public readonly constraint?: string;

  constructor(code: string, message: string, constraint?: string) {
    super(409, code, message);
    this.name = 'DatabaseConflictError';
    this.constraint = constraint;
  }
}

export class DatabaseValidationError extends AppError {
  constructor(code: string, message: string) {
    super(400, code, message);
    this.name = 'DatabaseValidationError';
  }
}

interface PgErrorShape {
  code?: string;
  constraint?: string;
  detail?: string;
  message?: string;
}

function asPgError(err: unknown): PgErrorShape | null {
  if (typeof err !== 'object' || err === null) {
    return null;
  }
  const record = err as Record<string, unknown>;
  if (typeof record.code !== 'string') {
    return null;
  }
  return {
    code: record.code,
    constraint: typeof record.constraint === 'string' ? record.constraint : undefined,
    detail: typeof record.detail === 'string' ? record.detail : undefined,
    message: typeof record.message === 'string' ? record.message : undefined,
  };
}

/**
 * Translates PostgreSQL SQLSTATE errors into safe, descriptive operational errors
 * without leaking internal connection strings or schema details.
 */
export function mapPostgresError(err: unknown): never {
  const pgErr = asPgError(err);
  if (!pgErr) {
    throw err;
  }

  // 23505 = unique_violation
  if (pgErr.code === '23505') {
    switch (pgErr.constraint) {
      case 'uq_balls_match_seq':
        throw new DatabaseConflictError(
          'DUPLICATE_BALL_SEQUENCE',
          'A ball delivery with this sequence number already exists for the match',
          pgErr.constraint,
        );
      case 'uq_balls_match_idempotency_key':
        throw new DatabaseConflictError(
          'DUPLICATE_DELIVERY',
          'A delivery with this idempotency key has already been processed for the match',
          pgErr.constraint,
        );
      case 'uq_predictions_user_over':
        throw new DatabaseConflictError(
          'DUPLICATE_PREDICTION',
          'You have already submitted a prediction for this over',
          pgErr.constraint,
        );
      case 'uq_ai_commentary_match_seq':
        throw new DatabaseConflictError(
          'DUPLICATE_AI_COMMENTARY',
          'AI commentary already exists for this ball sequence',
          pgErr.constraint,
        );
      case 'users_email_key':
        throw new DatabaseConflictError(
          'DUPLICATE_EMAIL',
          'An account with this email already exists',
          pgErr.constraint,
        );
      default:
        throw new DatabaseConflictError(
          'UNIQUE_CONSTRAINT_VIOLATION',
          'A record with the same unique key already exists',
          pgErr.constraint,
        );
    }
  }

  // 23503 = foreign_key_violation
  if (pgErr.code === '23503') {
    throw new DatabaseValidationError(
      'FOREIGN_KEY_VIOLATION',
      'Referenced match, innings, user, or ball record does not exist',
    );
  }

  // 23514 = check_violation
  if (pgErr.code === '23514') {
    throw new DatabaseValidationError(
      'CHECK_CONSTRAINT_VIOLATION',
      'Provided data violates database integrity rules',
    );
  }

  throw err;
}
