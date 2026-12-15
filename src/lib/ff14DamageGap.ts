import { DUMMY_HP, hpAt } from './ff14Dps';

type Point = [number, number];

/** 計測開始からの秒。開幕から毎分05秒〜25秒の20秒間を示す。 */
export function burstWindows(end: number): Point[] {
  const windows: Point[] = [];
  for (let start = 5; start < end; start += 60) {
    windows.push([start, Math.min(start + 20, end)]);
  }
  return windows;
}

/** 基準の残HP − 比較対象の残HP。正なら比較対象が先行。0秒間隔は全変化点。 */
export function damageGap(base: Point[], other: Point[], interval: number): Point[] {
  const end = Math.min(base.at(-1)?.[0] ?? 0, other.at(-1)?.[0] ?? 0);
  if (end <= 0) return [];
  const times = new Set([end]);
  if (interval > 0) {
    for (let t = 0; t < end; t += interval) times.add(t);
  } else {
    for (const points of [base, other]) {
      for (const [t] of points) {
        if (t > end) break;
        times.add(t);
      }
    }
  }
  const result: Point[] = [];
  for (const t of [...times].sort((a, b) => a - b)) {
    const a = hpAt(base, t);
    const b = hpAt(other, t);
    if (a !== null && b !== null) result.push([t, Math.round((a - b) * 10) / 10]);
  }
  return result;
}

export function formatGap(pt: number): string {
  if (pt === 0) return '±0.0 pt';
  const sign = pt > 0 ? '+' : '−';
  const damage = Math.round((Math.abs(pt) * DUMMY_HP) / 100);
  return `${sign}${Math.abs(pt).toFixed(1)} pt (≈${sign}${damage.toLocaleString('en-US')})`;
}
