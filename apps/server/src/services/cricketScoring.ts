import {
  ALLOWED_BATTER_RUNS,
  type BallRecord,
  type BatterRuns,
  type DeliveryInput,
  type DeliveryKind,
  type ExtraType,
  type InningsScoreSummary,
  type InningsScoringOptions,
  type InningsScoringState,
  type OverAndBallPosition,
  type ValidatedDelivery,
  type WicketType,
} from '@krikbuzz/shared';
import { AppError } from '../utils/AppError';

const VALID_EXTRA_TYPES = new Set<ExtraType>([
  'wide',
  'no_ball',
  'bye',
  'leg_bye',
]);

const VALID_WICKET_TYPES = new Set<WicketType>([
  'bowled',
  'caught',
  'lbw',
  'run_out',
  'stumped',
  'hit_wicket',
]);

const WIDE_ALLOWED_WICKETS = new Set<WicketType>([
  'stumped',
  'run_out',
  'hit_wicket',
]);

export class CricketValidationError extends AppError {
  constructor(message: string) {
    super(400, 'INVALID_DELIVERY', message);
    this.name = 'CricketValidationError';
  }
}

function isAllowedBatterRuns(value: number): value is BatterRuns {
  return (
    Number.isInteger(value) &&
    (ALLOWED_BATTER_RUNS as readonly number[]).includes(value)
  );
}

function validateExtraRules(
  input: DeliveryInput,
  runsOffBat: BatterRuns,
  extras: number,
): { kind: DeliveryKind; isLegalDelivery: boolean } {
  const { extraType, isLegalDelivery } = input;

  if (extraType === null) {
    if (extras !== 0) {
      throw new CricketValidationError(
        'Normal deliveries cannot have extras greater than 0',
      );
    }
    if (isLegalDelivery === false) {
      throw new CricketValidationError(
        'Normal deliveries must be marked as legal deliveries',
      );
    }
    return { kind: 'normal', isLegalDelivery: true };
  }

  if (!VALID_EXTRA_TYPES.has(extraType)) {
    throw new CricketValidationError(`Unsupported extraType: "${String(extraType)}"`);
  }

  if (extraType === 'wide') {
    if (isLegalDelivery === true) {
      throw new CricketValidationError(
        'Wide deliveries are illegal deliveries and cannot increment legal balls',
      );
    }
    if (runsOffBat !== 0) {
      throw new CricketValidationError(
        'Wide deliveries cannot record runs off the bat',
      );
    }
    if (extras < 1) {
      throw new CricketValidationError(
        'Wide deliveries must include at least 1 extra run',
      );
    }
    return { kind: 'wide', isLegalDelivery: false };
  }

  if (extraType === 'no_ball') {
    if (isLegalDelivery === true) {
      throw new CricketValidationError(
        'No-ball deliveries are illegal deliveries and cannot increment legal balls',
      );
    }
    if (extras < 1) {
      throw new CricketValidationError(
        'No-ball deliveries must include at least 1 penalty extra run',
      );
    }
    return { kind: 'no_ball', isLegalDelivery: false };
  }

  // Bye and Leg-bye are legal deliveries without bat runs.
  if (isLegalDelivery === false) {
    throw new CricketValidationError(
      `${extraType} deliveries are legal deliveries`,
    );
  }
  if (runsOffBat !== 0) {
    throw new CricketValidationError(
      `${extraType} deliveries cannot record runs off the bat`,
    );
  }
  if (extras < 1) {
    throw new CricketValidationError(
      `${extraType} deliveries must include at least 1 extra run`,
    );
  }
  return { kind: extraType, isLegalDelivery: true };
}

function validateWicketRules(
  input: DeliveryInput,
  extraType: ExtraType | null,
): { wicketType: WicketType | null; dismissedPlayer: string | null } {
  if (!input.wicket) {
    if (input.wicketType !== null || input.dismissedPlayer !== null) {
      throw new CricketValidationError(
        'Non-wicket deliveries must not include wicketType or dismissedPlayer',
      );
    }
    return { wicketType: null, dismissedPlayer: null };
  }

  if (!input.wicketType || !VALID_WICKET_TYPES.has(input.wicketType)) {
    throw new CricketValidationError(
      'Wicket deliveries must specify a valid wicketType',
    );
  }

  const dismissedPlayer = input.dismissedPlayer?.trim() ?? '';
  if (!dismissedPlayer) {
    throw new CricketValidationError(
      'Wicket deliveries must specify a non-empty dismissedPlayer',
    );
  }

  if (extraType === 'wide' && !WIDE_ALLOWED_WICKETS.has(input.wicketType)) {
    throw new CricketValidationError(
      `Dismissal type "${input.wicketType}" is not valid on a wide delivery`,
    );
  }

  if (extraType === 'no_ball' && input.wicketType !== 'run_out') {
    throw new CricketValidationError(
      `Dismissal type "${input.wicketType}" is not valid on a no-ball delivery; only run_out is allowed`,
    );
  }

  if (
    (extraType === 'bye' || extraType === 'leg_bye') &&
    input.wicketType !== 'run_out'
  ) {
    throw new CricketValidationError(
      `Dismissal type "${input.wicketType}" is not valid with ${extraType} extras; only run_out is allowed`,
    );
  }

  const striker = input.striker?.trim();
  const nonStriker = input.nonStriker?.trim();

  if (striker && input.wicketType !== 'run_out' && dismissedPlayer !== striker) {
    throw new CricketValidationError(
      'Only the striker can be dismissed for non-run-out wickets',
    );
  }

  if (
    striker &&
    nonStriker &&
    input.wicketType === 'run_out' &&
    dismissedPlayer !== striker &&
    dismissedPlayer !== nonStriker
  ) {
    throw new CricketValidationError(
      'Run-out dismissedPlayer must be either the striker or non-striker',
    );
  }

  return { wicketType: input.wicketType, dismissedPlayer };
}

/**
 * Validates a cricket delivery against scoring, legality, extras, and dismissal rules.
 */
export function validateDelivery(input: DeliveryInput): ValidatedDelivery {
  if (!isAllowedBatterRuns(input.runsOffBat)) {
    throw new CricketValidationError(
      `Batter runs must be one of ${ALLOWED_BATTER_RUNS.join(', ')}`,
    );
  }

  if (!Number.isInteger(input.extras) || input.extras < 0) {
    throw new CricketValidationError(
      'Extras must be a non-negative integer',
    );
  }

  const { kind, isLegalDelivery } = validateExtraRules(
    input,
    input.runsOffBat,
    input.extras,
  );
  const { wicketType, dismissedPlayer } = validateWicketRules(
    input,
    input.extraType,
  );

  return {
    kind,
    runsOffBat: input.runsOffBat,
    extras: input.extras,
    extraType: input.extraType,
    totalRuns: input.runsOffBat + input.extras,
    isLegalDelivery,
    wicket: input.wicket,
    wicketType,
    dismissedPlayer,
  };
}

/**
 * Formats legal deliveries into standard cricket overs notation (e.g., 7 -> "1.1", 6 -> "1.0").
 */
export function formatOvers(legalBalls: number): string {
  if (!Number.isInteger(legalBalls) || legalBalls < 0) {
    throw new CricketValidationError(
      'legalBalls must be a non-negative integer',
    );
  }
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrentOver = legalBalls % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

/**
 * Calculates current run rate using legal balls only (runs per 6 legal balls), rounded to 2 decimals.
 */
export function calculateRunRate(totalRuns: number, legalBalls: number): number {
  if (!Number.isInteger(totalRuns) || totalRuns < 0) {
    throw new CricketValidationError(
      'totalRuns must be a non-negative integer',
    );
  }
  if (!Number.isInteger(legalBalls) || legalBalls < 0) {
    throw new CricketValidationError(
      'legalBalls must be a non-negative integer',
    );
  }
  if (legalBalls === 0) {
    return 0;
  }
  const rate = (totalRuns * 6) / legalBalls;
  return Math.round(rate * 100) / 100;
}

/**
 * Summarizes an innings score from a base state and/or a sequence of deliveries.
 */
export function calculateInningsScore(
  deliveries: readonly Pick<
    BallRecord | ValidatedDelivery,
    'totalRuns' | 'isLegalDelivery' | 'wicket'
  >[],
  base: { totalRuns?: number; wickets?: number; legalBalls?: number } = {},
): InningsScoreSummary {
  let totalRuns = base.totalRuns ?? 0;
  let wickets = base.wickets ?? 0;
  let legalBalls = base.legalBalls ?? 0;

  if (!Number.isInteger(totalRuns) || totalRuns < 0) {
    throw new CricketValidationError('Base totalRuns must be a non-negative integer');
  }
  if (!Number.isInteger(wickets) || wickets < 0 || wickets > 10) {
    throw new CricketValidationError('Base wickets must be an integer between 0 and 10');
  }
  if (!Number.isInteger(legalBalls) || legalBalls < 0) {
    throw new CricketValidationError('Base legalBalls must be a non-negative integer');
  }

  for (const delivery of deliveries) {
    if (!Number.isInteger(delivery.totalRuns) || delivery.totalRuns < 0) {
      throw new CricketValidationError('Delivery totalRuns must be a non-negative integer');
    }
    totalRuns += delivery.totalRuns;
    if (delivery.isLegalDelivery) {
      legalBalls += 1;
    }
    if (delivery.wicket) {
      if (wickets >= 10) {
        throw new CricketValidationError('An innings cannot exceed 10 wickets');
      }
      wickets += 1;
    }
  }

  return {
    totalRuns,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    completedOvers: Math.floor(legalBalls / 6),
    ballsInCurrentOver: legalBalls % 6,
    currentRunRate: calculateRunRate(totalRuns, legalBalls),
  };
}

/**
 * Validates and applies a single delivery onto an existing innings tally.
 */
export function applyDeliveryToInnings(
  current: { totalRuns: number; wickets: number; legalBalls: number },
  delivery: DeliveryInput,
): InningsScoreSummary {
  const validated = validateDelivery(delivery);
  return calculateInningsScore([validated], current);
}

/**
 * Computes the 1-indexed overNumber, ballNumber, and updated overs string for a delivery.
 * Illegal deliveries (wides/no-balls) do not advance legalBalls or the over boundary.
 */
export function getNextDeliveryPosition(
  legalBallsBeforeDelivery: number,
  isLegalDelivery: boolean,
): OverAndBallPosition {
  if (!Number.isInteger(legalBallsBeforeDelivery) || legalBallsBeforeDelivery < 0) {
    throw new CricketValidationError(
      'legalBallsBeforeDelivery must be a non-negative integer',
    );
  }

  const overNumber = Math.floor(legalBallsBeforeDelivery / 6) + 1;
  const ballNumber = (legalBallsBeforeDelivery % 6) + 1;
  const legalBallsAfter = isLegalDelivery
    ? legalBallsBeforeDelivery + 1
    : legalBallsBeforeDelivery;

  return {
    overNumber,
    ballNumber,
    overs: formatOvers(legalBallsAfter),
  };
}

function validateMaxOvers(maxOvers: number | undefined): void {
  if (
    maxOvers !== undefined &&
    (!Number.isInteger(maxOvers) || maxOvers < 1)
  ) {
    throw new CricketValidationError(
      'maxOvers must be a positive integer when provided',
    );
  }
}

function assertNonNegativeInt(value: number, fieldName: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new CricketValidationError(
      `${fieldName} must be a non-negative integer`,
    );
  }
}

export function isInningsCompleted(
  state: Pick<InningsScoringState, 'wickets' | 'legalBalls' | 'inningsCompleted'>,
  maxOvers?: number,
): boolean {
  validateMaxOvers(maxOvers);
  return (
    state.inningsCompleted ||
    state.wickets >= 10 ||
    (maxOvers !== undefined && state.legalBalls >= maxOvers * 6)
  );
}

/**
 * Creates an immutable initial (or resumed) innings scoring state.
 */
export function createInningsState(
  initial: Partial<
    Pick<
      InningsScoringState,
      'totalRuns' | 'wickets' | 'legalBalls' | 'extras' | 'runsOffBat' | 'inningsCompleted'
    >
  > = {},
  options: Pick<InningsScoringOptions, 'maxOvers'> = {},
): InningsScoringState {
  validateMaxOvers(options.maxOvers);

  const totalRuns = initial.totalRuns ?? 0;
  const wickets = initial.wickets ?? 0;
  const legalBalls = initial.legalBalls ?? 0;
  const extras = initial.extras ?? 0;
  const runsOffBat = initial.runsOffBat ?? 0;

  assertNonNegativeInt(totalRuns, 'totalRuns');
  assertNonNegativeInt(legalBalls, 'legalBalls');
  assertNonNegativeInt(extras, 'extras');
  assertNonNegativeInt(runsOffBat, 'runsOffBat');

  if (!Number.isInteger(wickets) || wickets < 0 || wickets > 10) {
    throw new CricketValidationError(
      'wickets must be an integer between 0 and 10',
    );
  }

  const inningsCompleted =
    Boolean(initial.inningsCompleted) ||
    wickets >= 10 ||
    (options.maxOvers !== undefined && legalBalls >= options.maxOvers * 6);

  return {
    totalRuns,
    wickets,
    legalBalls,
    extras,
    runsOffBat,
    overs: formatOvers(legalBalls),
    currentRunRate: calculateRunRate(totalRuns, legalBalls),
    inningsCompleted,
  };
}

/**
 * Purely applies one delivery to the current innings scoring state, returning a new
 * immutable `InningsScoringState` and rejecting deliveries once the innings is completed.
 */
export function applyValidatedDelivery(
  state: InningsScoringState,
  delivery: DeliveryInput | ValidatedDelivery,
  options: InningsScoringOptions = {},
): InningsScoringState {
  validateMaxOvers(options.maxOvers);
  assertNonNegativeInt(state.totalRuns, 'totalRuns');
  assertNonNegativeInt(state.legalBalls, 'legalBalls');
  assertNonNegativeInt(state.extras, 'extras');
  assertNonNegativeInt(state.runsOffBat, 'runsOffBat');

  if (!Number.isInteger(state.wickets) || state.wickets < 0 || state.wickets > 10) {
    throw new CricketValidationError(
      'wickets must be an integer between 0 and 10',
    );
  }

  if (isInningsCompleted(state, options.maxOvers)) {
    throw new CricketValidationError(
      'Cannot apply delivery after innings completion',
    );
  }

  const validated = validateDelivery(delivery);

  const nextTotalRuns = state.totalRuns + validated.totalRuns;
  const nextRunsOffBat = state.runsOffBat + validated.runsOffBat;
  const nextExtras = state.extras + validated.extras;
  const nextWickets = state.wickets + (validated.wicket ? 1 : 0);
  const nextLegalBalls = state.legalBalls + (validated.isLegalDelivery ? 1 : 0);

  if (nextTotalRuns < state.totalRuns || nextLegalBalls < state.legalBalls) {
    throw new CricketValidationError(
      'Innings totals cannot decrease',
    );
  }

  const inningsCompleted =
    Boolean(options.markCompleted) ||
    nextWickets >= 10 ||
    (options.maxOvers !== undefined && nextLegalBalls >= options.maxOvers * 6);

  return {
    totalRuns: nextTotalRuns,
    wickets: nextWickets,
    legalBalls: nextLegalBalls,
    extras: nextExtras,
    runsOffBat: nextRunsOffBat,
    overs: formatOvers(nextLegalBalls),
    currentRunRate: calculateRunRate(nextTotalRuns, nextLegalBalls),
    inningsCompleted,
  };
}
