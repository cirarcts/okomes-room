import { describe, expect, it } from 'vitest';
import {
  averageDps,
  burstBreakdown,
  dpsSeries,
  estimatedDpsAt,
  formatDps,
  playbackDps,
} from './ff14EstimatedDps';

describe('推定DPS', () => {
  const points: [number, number][] = [
    [0, 100],
    [0, 99.9],
    [5, 90],
    [10, 85],
    [25, 60],
    [65, 10],
    [75.5, 0],
  ];
  it('同じ再生位置でも先に終了した記録だけ最終平均に固定し、巻き戻しにも追従する', () => {
    const short: [number, number][] = [
      [0, 100],
      [5, 90],
      [10, 0],
    ];
    expect(playbackDps(short, 0.9)).toBeNull();
    expect(playbackDps(short, 10)).toBe(941500);
    expect(playbackDps(short, 20)).toBe(941500);
    expect(playbackDps(points, 20)).toBe(1412250 / 20);
    expect(playbackDps(short, 5)).toBe(941500 / 5);
    expect(playbackDps([], 20)).toBeNull();
  });
  it('丸め前の時間で計算し、初撃と最後の端数を含める', () => {
    expect(formatDps(averageDps(284.118))).toBe('33,138');
    expect(estimatedDpsAt(points, 1, 0)).toBe(9415);
    expect(dpsSeries(points, 0).at(-1)).toEqual([75.5, averageDps(75.5)]);
  });
  it('計測前・初回1秒未満・終了後・直近の時間不足には値を出さない', () => {
    expect(formatDps(averageDps(0))).toBe('—');
    for (const t of [-1, 0, 0.99, 76]) expect(estimatedDpsAt(points, t, 0)).toBeNull();
    expect(estimatedDpsAt(points, 9, 10)).toBeNull();
    expect(dpsSeries([], 5)).toEqual([]);
  });
  it('直近の開始境界での攻撃を二重計上しない', () => {
    expect(dpsSeries(points, 5)[0]).toEqual([5, (9415000 * 0.1) / 5]);
    expect(estimatedDpsAt(points, 10, 5)).toBe(94150);
    expect(estimatedDpsAt(points, 10, 10)).toBe(141225);
    expect(estimatedDpsAt(points, 60, 30)).toBe(0);
  });
  it('完走した区間、途中終了した区間、非バーストの合計を分ける', () => {
    expect(burstBreakdown(points)).toEqual({
      bursts: [
        { start: 5, seconds: 20, dps: 2824500 / 20 },
        { start: 65, seconds: 10.5, dps: 941500 / 10.5 },
      ],
      outside: 5649000 / 45,
    });
    expect(
      burstBreakdown([
        [0, 100],
        [5, 0],
      ]),
    ).toEqual({ bursts: [], outside: 9415000 / 5 });
  });
});
