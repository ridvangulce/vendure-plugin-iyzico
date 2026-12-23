import { describe, expect, it } from 'vitest';

import { allocate } from './allocate';
import { formatHundredths, toHundredths } from './money';

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** Small seeded generator (mulberry32), so a failure can be reproduced. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

describe('allocate', () => {
  it('keeps weights that already add up to the total', () => {
    expect(allocate(3050, [2050, 1000])).toEqual([2050, 1000]);
  });

  it('spreads a missing unit without losing it', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
  });

  it('adds up to the total for random baskets', () => {
    const next = random(1);
    const int = (max: number) => Math.floor(next() * max) + 1;
    for (let i = 0; i < 5000; i++) {
      const weights = Array.from({ length: int(30) }, () => int(next() < 0.2 ? 5 : 2_000_000_000));
      const total = int(2_000_000_000);
      const parts = allocate(total, weights);
      const exact = weights.map((weight) => (weight / sum(weights)) * total);
      expect(sum(parts)).toBe(total);
      expect(parts.every((part, n) => part >= 0 && Math.abs(part - exact[n]!) < 1.001)).toBe(true);
    }
  });

  it('needs a positive weight', () => {
    expect(() => allocate(100, [])).toThrow();
    expect(() => allocate(100, [0])).toThrow();
  });
});

describe('money', () => {
  it.each([
    [1, '0.01'],
    [10, '0.10'],
    [1050, '10.50'],
    [2_147_483_647, '21474836.47'],
  ])('formats %i as %s', (amount, expected) => {
    expect(formatHundredths(amount)).toBe(expected);
  });

  it.each([
    [1050, 2, 1050],
    [10505, 3, 1051],
    [10, 0, 1000],
  ])('converts %i with precision %i to %i', (amount, precision, expected) => {
    expect(toHundredths(amount, precision)).toBe(expected);
  });
});
