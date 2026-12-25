import type { DeliveryInput } from '@krikbuzz/shared';
import { describe, expect, it } from 'vitest';
import {
  applyDeliveryToInnings,
  applyValidatedDelivery,
  calculateInningsScore,
  calculateRunRate,
  createInningsState,
  CricketValidationError,
  formatOvers,
  getNextDeliveryPosition,
  isInningsCompleted,
  validateDelivery,
} from '../src/services/cricketScoring';

function makeNormalDelivery(
  overrides: Partial<DeliveryInput> = {},
): DeliveryInput {
  return {
    runsOffBat: 0,
    extras: 0,
    extraType: null,
    wicket: false,
    wicketType: null,
    dismissedPlayer: null,
    striker: 'Aarav Mehta',
    nonStriker: 'Rohan Kulkarni',
    ...overrides,
  };
}

describe('Module 04 Stage 4.1 - Cricket Delivery Validation & Scoring', () => {
  it('validates dot ball, single, four, and six as legal deliveries', () => {
    const dot = validateDelivery(makeNormalDelivery({ runsOffBat: 0 }));
    expect(dot).toMatchObject({
      kind: 'normal',
      runsOffBat: 0,
      extras: 0,
      totalRuns: 0,
      isLegalDelivery: true,
      wicket: false,
    });

    const single = validateDelivery(makeNormalDelivery({ runsOffBat: 1 }));
    expect(single.totalRuns).toBe(1);
    expect(single.isLegalDelivery).toBe(true);

    const four = validateDelivery(makeNormalDelivery({ runsOffBat: 4 }));
    expect(four.totalRuns).toBe(4);
    expect(four.isLegalDelivery).toBe(true);

    const six = validateDelivery(makeNormalDelivery({ runsOffBat: 6 }));
    expect(six.totalRuns).toBe(6);
    expect(six.isLegalDelivery).toBe(true);
  });

  it('validates wide and no-ball as illegal deliveries with correct run totals', () => {
    const wide = validateDelivery(
      makeNormalDelivery({
        runsOffBat: 0,
        extras: 1,
        extraType: 'wide',
      }),
    );
    expect(wide).toMatchObject({
      kind: 'wide',
      runsOffBat: 0,
      extras: 1,
      totalRuns: 1,
      isLegalDelivery: false,
    });

    const noBallWithFour = validateDelivery(
      makeNormalDelivery({
        runsOffBat: 4,
        extras: 1,
        extraType: 'no_ball',
      }),
    );
    expect(noBallWithFour).toMatchObject({
      kind: 'no_ball',
      runsOffBat: 4,
      extras: 1,
      totalRuns: 5,
      isLegalDelivery: false,
    });
  });

  it('validates bye and leg-bye as legal deliveries', () => {
    const bye = validateDelivery(
      makeNormalDelivery({
        runsOffBat: 0,
        extras: 2,
        extraType: 'bye',
      }),
    );
    expect(bye).toMatchObject({
      kind: 'bye',
      runsOffBat: 0,
      extras: 2,
      totalRuns: 2,
      isLegalDelivery: true,
    });

    const legBye = validateDelivery(
      makeNormalDelivery({
        runsOffBat: 0,
        extras: 1,
        extraType: 'leg_bye',
      }),
    );
    expect(legBye).toMatchObject({
      kind: 'leg_bye',
      runsOffBat: 0,
      extras: 1,
      totalRuns: 1,
      isLegalDelivery: true,
    });
  });

  it('validates wicket deliveries including bowled, run_out, and wide+stumped', () => {
    const bowled = validateDelivery(
      makeNormalDelivery({
        wicket: true,
        wicketType: 'bowled',
        dismissedPlayer: 'Aarav Mehta',
      }),
    );
    expect(bowled).toMatchObject({
      wicket: true,
      wicketType: 'bowled',
      dismissedPlayer: 'Aarav Mehta',
      isLegalDelivery: true,
    });

    const nonStrikerRunOut = validateDelivery(
      makeNormalDelivery({
        runsOffBat: 1,
        wicket: true,
        wicketType: 'run_out',
        dismissedPlayer: 'Rohan Kulkarni',
      }),
    );
    expect(nonStrikerRunOut.wicketType).toBe('run_out');
    expect(nonStrikerRunOut.dismissedPlayer).toBe('Rohan Kulkarni');

    const stumpedOnWide = validateDelivery(
      makeNormalDelivery({
        extras: 1,
        extraType: 'wide',
        wicket: true,
        wicketType: 'stumped',
        dismissedPlayer: 'Aarav Mehta',
      }),
    );
    expect(stumpedOnWide.isLegalDelivery).toBe(false);
    expect(stumpedOnWide.wicketType).toBe('stumped');
  });

  it('rejects invalid and contradictory delivery combinations', () => {
    const invalidCases: DeliveryInput[] = [
      // Unsupported batter runs (5 or negative)
      makeNormalDelivery({ runsOffBat: 5 }),
      makeNormalDelivery({ runsOffBat: -1 }),
      // Normal delivery with extras or marked illegal
      makeNormalDelivery({ extras: 1 }),
      makeNormalDelivery({ isLegalDelivery: false }),
      // Wide with runsOffBat, 0 extras, marked legal, or bowled dismissal
      makeNormalDelivery({ extraType: 'wide', extras: 1, runsOffBat: 1 }),
      makeNormalDelivery({ extraType: 'wide', extras: 0 }),
      makeNormalDelivery({ extraType: 'wide', extras: 1, isLegalDelivery: true }),
      makeNormalDelivery({
        extraType: 'wide',
        extras: 1,
        wicket: true,
        wicketType: 'bowled',
        dismissedPlayer: 'Aarav Mehta',
      }),
      // No-ball with 0 extras, marked legal, or caught dismissal
      makeNormalDelivery({ extraType: 'no_ball', extras: 0 }),
      makeNormalDelivery({ extraType: 'no_ball', extras: 1, isLegalDelivery: true }),
      makeNormalDelivery({
        extraType: 'no_ball',
        extras: 1,
        wicket: true,
        wicketType: 'caught',
        dismissedPlayer: 'Aarav Mehta',
      }),
      // Bye / leg-bye with bat runs, 0 extras, or marked illegal
      makeNormalDelivery({ extraType: 'bye', extras: 1, runsOffBat: 2 }),
      makeNormalDelivery({ extraType: 'leg_bye', extras: 0 }),
      makeNormalDelivery({ extraType: 'bye', extras: 1, isLegalDelivery: false }),
      // Contradictory wicket fields
      makeNormalDelivery({ wicket: false, wicketType: 'bowled', dismissedPlayer: null }),
      makeNormalDelivery({ wicket: true, wicketType: null, dismissedPlayer: 'Aarav Mehta' }),
      makeNormalDelivery({ wicket: true, wicketType: 'lbw', dismissedPlayer: '' }),
      makeNormalDelivery({
        wicket: true,
        wicketType: 'bowled',
        dismissedPlayer: 'Rohan Kulkarni',
      }),
    ];

    for (const invalidCase of invalidCases) {
      expect(() => validateDelivery(invalidCase)).toThrow(CricketValidationError);
    }
  });

  it('handles over transitions after six legal deliveries and prevents extras from advancing the over', () => {
    // 5 legal balls already bowled -> 6th legal ball completes over 1 ("1.0")
    expect(getNextDeliveryPosition(5, true)).toEqual({
      overNumber: 1,
      ballNumber: 6,
      overs: '1.0',
    });

    // Next legal ball transitions to over 2, ball 1 ("1.1")
    expect(getNextDeliveryPosition(6, true)).toEqual({
      overNumber: 2,
      ballNumber: 1,
      overs: '1.1',
    });

    // Wide or no-ball at 5 legal balls keeps overs at "0.5"
    expect(getNextDeliveryPosition(5, false)).toEqual({
      overNumber: 1,
      ballNumber: 6,
      overs: '0.5',
    });

    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(120)).toBe('20.0');
  });

  it('calculates total runs, wickets, legal balls, overs, and run rate accurately across an over with extras', () => {
    const overDeliveries: DeliveryInput[] = [
      makeNormalDelivery({ runsOffBat: 0 }), // 0.1 - dot
      makeNormalDelivery({ runsOffBat: 1 }), // 0.2 - single
      makeNormalDelivery({ extraType: 'wide', extras: 1 }), // still 0.2 - wide
      makeNormalDelivery({ runsOffBat: 4 }), // 0.3 - four
      makeNormalDelivery({ extraType: 'no_ball', extras: 1, runsOffBat: 6 }), // still 0.3 - no-ball + 6
      makeNormalDelivery({ extraType: 'bye', extras: 2 }), // 0.4 - bye
      makeNormalDelivery({ extraType: 'leg_bye', extras: 1 }), // 0.5 - leg-bye
      makeNormalDelivery({
        runsOffBat: 0,
        wicket: true,
        wicketType: 'caught',
        dismissedPlayer: 'Aarav Mehta',
      }), // 0.6 - wicket, completes over 1
    ];

    const validated = overDeliveries.map(validateDelivery);
    const summary = calculateInningsScore(validated);

    // Runs: 0 + 1 + 1 + 4 + 7 + 2 + 1 + 0 = 16; legal balls = 6 (1.0 over); run rate = 16.00
    expect(summary).toEqual({
      totalRuns: 16,
      wickets: 1,
      legalBalls: 6,
      overs: '1.0',
      completedOvers: 1,
      ballsInCurrentOver: 0,
      currentRunRate: 16,
    });

    // Applying 1 more single transitions to 1.1 overs (7 legal balls, 17 runs)
    const afterNext = applyDeliveryToInnings(
      summary,
      makeNormalDelivery({ runsOffBat: 1 }),
    );
    expect(afterNext).toEqual({
      totalRuns: 17,
      wickets: 1,
      legalBalls: 7,
      overs: '1.1',
      completedOvers: 1,
      ballsInCurrentOver: 1,
      currentRunRate: 14.57,
    });

    expect(calculateRunRate(0, 0)).toBe(0);
    expect(calculateRunRate(45, 30)).toBe(9);
  });

  it('prevents an innings from exceeding 10 wickets', () => {
    expect(() =>
      applyDeliveryToInnings(
        { totalRuns: 120, wickets: 10, legalBalls: 80 },
        makeNormalDelivery({
          wicket: true,
          wicketType: 'bowled',
          dismissedPlayer: 'Aarav Mehta',
        }),
      ),
    ).toThrow(CricketValidationError);
  });
});

describe('Module 04 Stage 4.2 - Innings Scoring Engine', () => {
  it('accumulates consecutive deliveries, over transitions, multiple extras, and run-rate accurately', () => {
    const initial = createInningsState();
    expect(initial).toEqual({
      totalRuns: 0,
      wickets: 0,
      legalBalls: 0,
      extras: 0,
      runsOffBat: 0,
      overs: '0.0',
      currentRunRate: 0,
      inningsCompleted: false,
    });

    const deliveries: DeliveryInput[] = [
      makeNormalDelivery({ runsOffBat: 4 }), // 0.1 -> 4 runs (4 bat, 0 ext)
      makeNormalDelivery({ extraType: 'wide', extras: 1 }), // 0.1 -> 5 runs (4 bat, 1 ext)
      makeNormalDelivery({ extraType: 'no_ball', extras: 1, runsOffBat: 6 }), // 0.1 -> 12 runs (10 bat, 2 ext)
      makeNormalDelivery({ extraType: 'bye', extras: 2 }), // 0.2 -> 14 runs (10 bat, 4 ext)
      makeNormalDelivery({ extraType: 'leg_bye', extras: 1 }), // 0.3 -> 15 runs (10 bat, 5 ext)
      makeNormalDelivery({ runsOffBat: 1 }), // 0.4 -> 16 runs (11 bat, 5 ext)
      makeNormalDelivery({ runsOffBat: 0 }), // 0.5 -> 16 runs
      makeNormalDelivery({ runsOffBat: 2 }), // 1.0 -> 18 runs (13 bat, 5 ext)
      makeNormalDelivery({ runsOffBat: 1 }), // 1.1 -> 19 runs (14 bat, 5 ext)
    ];

    let state = initial;
    for (const delivery of deliveries) {
      state = applyValidatedDelivery(state, delivery);
    }

    expect(state).toEqual({
      totalRuns: 19,
      wickets: 0,
      legalBalls: 7,
      extras: 5,
      runsOffBat: 14,
      overs: '1.1',
      // 19 * 6 / 7 = 16.2857... -> 16.29
      currentRunRate: 16.29,
      inningsCompleted: false,
    });
  });

  it('keeps previous state strictly immutable across updates', () => {
    const frozenState = Object.freeze(
      createInningsState({
        totalRuns: 10,
        wickets: 1,
        legalBalls: 6,
        extras: 2,
        runsOffBat: 8,
      }),
    );

    const nextState = applyValidatedDelivery(
      frozenState,
      makeNormalDelivery({
        runsOffBat: 4,
      }),
    );

    expect(nextState).not.toBe(frozenState);
    expect(frozenState.totalRuns).toBe(10);
    expect(frozenState.legalBalls).toBe(6);
    expect(frozenState.overs).toBe('1.0');

    expect(nextState).toEqual({
      totalRuns: 14,
      wickets: 1,
      legalBalls: 7,
      extras: 2,
      runsOffBat: 12,
      overs: '1.1',
      currentRunRate: 12,
      inningsCompleted: false,
    });
  });

  it('accumulates wickets and marks innings completed on the 10th wicket', () => {
    let state = createInningsState({
      totalRuns: 142,
      wickets: 8,
      legalBalls: 110,
      extras: 8,
      runsOffBat: 134,
    });

    state = applyValidatedDelivery(
      state,
      makeNormalDelivery({
        wicket: true,
        wicketType: 'caught',
        dismissedPlayer: 'Aarav Mehta',
      }),
    );
    expect(state.wickets).toBe(9);
    expect(state.legalBalls).toBe(111);
    expect(state.inningsCompleted).toBe(false);

    state = applyValidatedDelivery(
      state,
      makeNormalDelivery({
        wicket: true,
        wicketType: 'bowled',
        dismissedPlayer: 'Aarav Mehta',
      }),
    );
    expect(state.wickets).toBe(10);
    expect(state.legalBalls).toBe(112);
    expect(state.overs).toBe('18.4');
    expect(state.inningsCompleted).toBe(true);

    expect(() =>
      applyValidatedDelivery(state, makeNormalDelivery({ runsOffBat: 1 })),
    ).toThrow(CricketValidationError);
  });

  it('completes innings at configured maximum overs and ignores extra deliveries before maxOvers is reached', () => {
    let state = createInningsState(
      {
        totalRuns: 15,
        wickets: 1,
        legalBalls: 5,
        extras: 1,
        runsOffBat: 14,
      },
      { maxOvers: 1 },
    );

    expect(state.inningsCompleted).toBe(false);

    // Wide on 0.5 does not complete the 1-over innings
    state = applyValidatedDelivery(
      state,
      makeNormalDelivery({ extraType: 'wide', extras: 1 }),
      { maxOvers: 1 },
    );
    expect(state.legalBalls).toBe(5);
    expect(state.overs).toBe('0.5');
    expect(state.inningsCompleted).toBe(false);

    // 6th legal delivery completes 1.0 over and marks innings completed
    state = applyValidatedDelivery(
      state,
      makeNormalDelivery({ runsOffBat: 2 }),
      { maxOvers: 1 },
    );
    expect(state.totalRuns).toBe(18);
    expect(state.legalBalls).toBe(6);
    expect(state.overs).toBe('1.0');
    expect(state.inningsCompleted).toBe(true);

    expect(() =>
      applyValidatedDelivery(
        state,
        makeNormalDelivery({ runsOffBat: 1 }),
        { maxOvers: 1 },
      ),
    ).toThrow(CricketValidationError);
  });

  it('supports explicit innings completion and rejects negative/invalid states', () => {
    const state = createInningsState({ totalRuns: 80, wickets: 3, legalBalls: 60 });
    const declared = applyValidatedDelivery(
      state,
      makeNormalDelivery({ runsOffBat: 0 }),
      { markCompleted: true },
    );

    expect(declared.inningsCompleted).toBe(true);
    expect(isInningsCompleted(declared)).toBe(true);
    expect(() =>
      applyValidatedDelivery(declared, makeNormalDelivery({ runsOffBat: 1 })),
    ).toThrow(CricketValidationError);

    expect(() =>
      createInningsState({ totalRuns: -1 }),
    ).toThrow(CricketValidationError);
    expect(() =>
      createInningsState({ wickets: 11 }),
    ).toThrow(CricketValidationError);
    expect(() =>
      createInningsState({}, { maxOvers: 0 }),
    ).toThrow(CricketValidationError);
  });
});
