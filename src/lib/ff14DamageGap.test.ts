import { describe, expect, it } from 'vitest';
import { burstWindows, damageGap, formatGap } from './ff14DamageGap';

describe('バースト区間', () => {
  it('毎分05秒からの20秒間を示し、最後は計測終了で切る', () => {
    expect(burstWindows(307)).toEqual([
      [5, 25],
      [65, 85],
      [125, 145],
      [185, 205],
      [245, 265],
      [305, 307],
    ]);
  });
  it('開始と同時に終わる区間は描かない', () => {
    expect(burstWindows(5)).toEqual([]);
    expect(burstWindows(65)).toEqual([[5, 25]]);
  });
});
describe('累積火力差', () => {
  const a: [number, number][] = [
    [0, 100],
    [0, 99.9],
    [3, 95],
    [12, 0],
  ];
  const b: [number, number][] = [
    [0, 100],
    [0, 99.4],
    [5, 90],
    [21, 0],
  ];
  it('初撃、逆転、端数の終了時刻を含み、先に削り切ったところで止まる', () => {
    expect(damageGap(a, b, 5)).toEqual([
      [0, 0.5],
      [5, 5],
      [10, 5],
      [12, -90],
    ]);
    expect(damageGap(b, a, 10)).toEqual([
      [0, -0.5],
      [10, -5],
      [12, 90],
    ]);
  });
  it('全変化点は両者の時刻を重複なく使う', () => {
    expect(damageGap(a, b, 0)).toEqual([
      [0, 0.5],
      [3, -4.4],
      [5, 5],
      [12, -90],
    ]);
    expect(damageGap(a, a, 0)).toEqual([
      [0, 0],
      [3, 0],
      [12, 0],
    ]);
  });
  it('欠損時に差を捏造しない', () => expect(damageGap(a, [], 5)).toEqual([]));
  it('推定ダメージに換算する', () => expect(formatGap(4.4)).toBe('+4.4 pt (≈+414,260)'));
});
