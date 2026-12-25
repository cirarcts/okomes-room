import { describe, expect, it } from 'vitest';
import { hitRates, type HitCounts } from './ff14HitRates';

const counts = (override: Partial<HitCounts> = {}): HitCounts => ({
  normal: 0,
  critical: 0,
  directHit: 0,
  criticalDirectHit: 0,
  unclassified: 0,
  ...override,
});

describe('hitRates', () => {
  it('両方が出たヒットを、どちらの率にも含める', () => {
    const take = counts({ normal: 5, critical: 1, directHit: 2, criticalDirectHit: 2 });
    expect(hitRates([take])).toEqual({ hits: 10, critical: 30, directHit: 40 });
  });

  it('判定を決められなかったヒットは分母に入れない', () => {
    const take = counts({ normal: 3, critical: 1, unclassified: 6 });
    expect(hitRates([take])).toEqual({ hits: 4, critical: 25, directHit: 0 });
  });

  it('複数のテイクは件数を合算する', () => {
    const takes = [counts({ critical: 10 }), counts({ normal: 30 })];
    expect(hitRates(takes)).toEqual({ hits: 40, critical: 25, directHit: 0 });
  });

  it('数えたヒットがなければ率を出さない', () => {
    expect(hitRates([])).toBeNull();
    expect(hitRates([counts({ unclassified: 2 })])).toBeNull();
  });
});
