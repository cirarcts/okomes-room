import { describe, expect, it } from 'vitest';

import { compareJobs, formatDuration, hpAt, toHpSeries, type Take } from './ff14Dps';

function take(overrides: Partial<Take> & Pick<Take, 'id' | 'durationSec'>): Take {
  return {
    job: 'VPR',
    category: 'pure',
    status: 'valid',
    recordedOn: new Date('2026-12-01'),
    ...overrides,
  };
}

describe('compareJobs', () => {
  it('ジョブごとの最速テイクを、計測時間の短い順に並べる', () => {
    const result = compareJobs([
      take({ id: 'vpr-1', job: 'VPR', durationSec: 275 }),
      take({ id: 'blm-1', job: 'BLM', durationSec: 268 }),
      take({ id: 'vpr-2', job: 'VPR', durationSec: 270 }),
    ]);
    expect(result?.basis).toBe('valid');
    expect(result?.results.map((r) => [r.job, r.best.id, r.takeCount])).toEqual([
      ['BLM', 'blm-1', 1],
      ['VPR', 'vpr-2', 2],
    ]);
  });

  it('最速との差と相対火力（最速を100とした計測時間の逆数の比）を求める', () => {
    const result = compareJobs([
      take({ id: 'a', job: 'BLM', durationSec: 250 }),
      take({ id: 'b', job: 'VPR', durationSec: 275 }),
    ]);
    const [first, second] = result?.results ?? [];
    expect(first.gapSec).toBe(0);
    expect(first.relativePower).toBe(100);
    expect(second.gapSec).toBe(25);
    expect(second.relativePower).toBeCloseTo((250 / 275) * 100);
  });

  it('有効テイクがあれば、試験記録と除外テイクは比較に使わない', () => {
    const result = compareJobs([
      take({ id: 'trial', job: 'VPR', status: 'trial', durationSec: 200 }),
      take({ id: 'invalid', job: 'BLM', status: 'invalid', durationSec: 100 }),
      take({ id: 'valid', job: 'BLM', durationSec: 270 }),
    ]);
    expect(result?.basis).toBe('valid');
    expect(result?.results.map((r) => r.best.id)).toEqual(['valid']);
  });

  it('有効テイクがなければ、試験記録で比較する（除外テイクは使わない）', () => {
    const result = compareJobs([
      take({ id: 'trial', status: 'trial', durationSec: 271 }),
      take({ id: 'invalid', status: 'invalid', durationSec: 100 }),
    ]);
    expect(result?.basis).toBe('trial');
    expect(result?.results.map((r) => [r.best.id, r.takeCount])).toEqual([['trial', 1]]);
  });

  it('条件を変えた記録は、最速でも順位と記録数に含めない', () => {
    const result = compareJobs([
      take({ id: 'base', durationSec: 270 }),
      take({ id: 'materia', durationSec: 250, variant: 'materia' }),
      take({ id: 'only-materia', job: 'BLM', durationSec: 240, variant: 'materia' }),
    ]);
    expect(result?.results.map((r) => [r.best.id, r.takeCount])).toEqual([['base', 1]]);
    expect(
      compareJobs([
        take({ id: 'trial', status: 'trial', durationSec: 270 }),
        take({ id: 'materia', durationSec: 250, variant: 'materia' }),
      ])?.basis,
    ).toBe('trial');
  });

  it('同じ計測時間なら、先に記録したテイクを代表にする', () => {
    const result = compareJobs([
      take({ id: 'later', durationSec: 270, recordedOn: new Date('2026-12-02') }),
      take({ id: 'earlier', durationSec: 270, recordedOn: new Date('2026-12-01') }),
    ]);
    expect(result?.results[0].best.id).toBe('earlier');
  });

  it('比較できる記録がなければ null を返す', () => {
    expect(compareJobs([])).toBeNull();
    expect(compareJobs([take({ id: 'x', status: 'invalid', durationSec: 1 })])).toBeNull();
  });
});

describe('toHpSeries', () => {
  it('開始からの経過秒にし、開始時の100%とリセット時の0%を加える', () => {
    const series = toHpSeries({
      events: { startSec: 4.872, resetSec: 276.193 },
      hpPercent: [
        [4.872, 98.8],
        [6.1, 97.5],
        [273.874, 0.2],
      ],
    });
    expect(series).toEqual([
      [0, 100],
      [0, 98.8],
      [1.228, 97.5],
      [269.002, 0.2],
      [271.321, 0],
    ]);
  });
});

describe('formatDuration', () => {
  it.each([
    [271.321, '4:31.32'],
    [59.999, '1:00.00'],
    [5.5, '0:05.50'],
    [0, '0:00.00'],
  ])('%f秒を %s と表す', (seconds, expected) => {
    expect(formatDuration(seconds)).toBe(expected);
  });
});

describe('hpAt', () => {
  const series: [number, number][] = [
    [0, 100],
    [0, 98.8],
    [1.5, 97.5],
    [10, 0],
  ];

  it.each([
    [0, 98.8],
    [1.499, 98.8],
    [1.5, 97.5],
    [9.999, 97.5],
    [10, 0],
  ])('%f秒の時点のHP%%は %f', (elapsed, expected) => {
    expect(hpAt(series, elapsed)).toBe(expected);
  });

  it('範囲外は null を返す', () => {
    expect(hpAt(series, -0.1)).toBeNull();
    expect(hpAt(series, 10.1)).toBeNull();
    expect(hpAt([], 0)).toBeNull();
  });
});
