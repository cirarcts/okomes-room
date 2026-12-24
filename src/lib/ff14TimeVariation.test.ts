import { describe, expect, it } from 'vitest';

import { compareVariant, summarizeTimeVariation } from './ff14TimeVariation';

type VariationTake = Parameters<typeof summarizeTimeVariation>[0][number];

function take(overrides: Partial<VariationTake> = {}): VariationTake {
  return {
    id: 'take-a',
    recordedOn: new Date('2026-12-16'),
    job: 'VPR',
    patch: '7.58',
    itemLevel: 770,
    status: 'valid',
    durationSec: 300,
    ...overrides,
  };
}

describe('summarizeTimeVariation', () => {
  it('丸め前の計測時間から標本標準偏差とCVを求め、同じタイムも数える', () => {
    const [condition] = summarizeTimeVariation([
      take({ id: 'slow', durationSec: 303 }),
      take({ id: 'take-a', durationSec: 300 }),
      take({ id: 'take-b', durationSec: 300, recordedAt: '2026-12-16T16:40:23+09:00' }),
    ]);
    const [row] = condition.series;
    expect(row).toMatchObject({
      takes: [
        { id: 'take-a', durationSec: 300 },
        { id: 'take-b', durationSec: 300, recordedAt: '2026-12-16T16:40:23+09:00' },
        { id: 'slow', durationSec: 303 },
      ],
      fastest: 300,
      slowest: 303,
      mean: 301,
      range: 3,
    });
    expect(row.sampleSd).toBeCloseTo(Math.sqrt(3));
    expect(row.cvPercent).toBeCloseTo((Math.sqrt(3) / 301) * 100);
  });

  it('パッチ・IL・ジョブ・測定セットが異なる記録を混ぜない', () => {
    const groups = summarizeTimeVariation([
      take(),
      take({ measurementSet: 'opener-a' }),
      take({ measurementSet: 'opener-b' }),
      take({ measurementSet: 'opener-a', durationSec: 301 }),
      take({ job: 'SAM', measurementSet: 'opener-a' }),
      take({ patch: '7.50', measurementSet: 'opener-a' }),
      take({ itemLevel: 760, measurementSet: 'opener-a' }),
    ]);
    expect(groups.map(({ patch, itemLevel }) => [patch, itemLevel])).toEqual([
      ['7.58', 770],
      ['7.58', 760],
      ['7.50', 770],
    ]);
    expect(
      groups[0].series.map(({ job, measurementSet, takes }) => [
        job,
        measurementSet,
        takes.map(({ durationSec }) => durationSec),
      ]),
    ).toEqual([
      ['SAM', 'opener-a', [300]],
      ['VPR', undefined, [300]],
      ['VPR', 'opener-a', [300, 301]],
      ['VPR', 'opener-b', [300]],
    ]);
  });

  it('試験・無効・条件が不明な記録を除き、1件の標準偏差とCVは空欄にする', () => {
    const excluded = [
      take({ status: 'trial' }),
      take({ status: 'invalid' }),
      take({ patch: undefined }),
      take({ itemLevel: undefined }),
    ];
    expect(summarizeTimeVariation(excluded)).toEqual([]);
    expect(summarizeTimeVariation([...excluded, take()])[0].series[0]).toMatchObject({
      takes: [{ durationSec: 300 }],
      sampleSd: null,
      cvPercent: null,
    });
  });
});

describe('compareVariant', () => {
  it('同じジョブの基準の記録との差を求め、基準の集計には混ぜない', () => {
    const takes = [
      take({ id: 'base-a', durationSec: 290 }),
      take({ id: 'base-b', durationSec: 310, measurementSet: 'opener-a' }),
      take({ id: 'materia-a', durationSec: 280, variant: 'materia', measurementSet: 'materia-a' }),
      take({ id: 'materia-b', durationSec: 290, variant: 'materia' }),
    ];
    const [condition] = compareVariant(takes, 'materia');
    expect(condition).toMatchObject({ patch: '7.58', itemLevel: 770 });
    expect(condition.jobs).toHaveLength(1);
    expect(condition.jobs[0]).toMatchObject({
      job: 'VPR',
      baseline: { takes: [{ id: 'base-a' }, { id: 'base-b' }], mean: 300 },
      variant: { takes: [{ id: 'materia-a' }, { id: 'materia-b' }], mean: 285 },
      fastestDiffSec: -10,
      meanDiffSec: -15,
      meanDiffPercent: -5,
    });

    const baselineIds = summarizeTimeVariation(takes)[0].series.flatMap((row) =>
      row.takes.map(({ id }) => id),
    );
    expect(baselineIds).toEqual(['base-a', 'base-b']);
  });

  it('ジョブ・パッチ・ILがそろう組がなければ比較しない', () => {
    const materia = take({ id: 'materia', variant: 'materia' });
    expect(compareVariant([materia], 'materia')).toEqual([]);
    expect(compareVariant([take()], 'materia')).toEqual([]);
    for (const other of [
      take({ job: 'BLM' }),
      take({ patch: '7.5' }),
      take({ itemLevel: 790 }),
      take({ status: 'trial' }),
    ]) {
      expect(compareVariant([materia, other], 'materia')).toEqual([]);
    }
  });
});
