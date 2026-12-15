import { burstWindows } from './ff14DamageGap';
import { DUMMY_HP, hpAt } from './ff14Dps';

type Point = [number, number];

export const DPS_WINDOWS = [0, 5, 10, 30] as const;
export type DpsWindow = (typeof DPS_WINDOWS)[number];

export function formatDps(value: number | null): string {
  return value === null ? '—' : Math.round(value).toLocaleString('en-US');
}

export function averageDps(seconds: number): number | null {
  return seconds > 0 ? DUMMY_HP / seconds : null;
}

// 0秒には初撃と満タンの両方がある。先頭区間には初撃を含め、以降は (start, end] で数える。
function damageBetween(points: Point[], start: number, end: number): number | null {
  const from = start === 0 ? 100 : hpAt(points, start);
  const to = hpAt(points, end);
  if (from === null || to === null || end <= start) return null;
  return (Math.round((from - to) * 10) * DUMMY_HP) / 1000;
}

/** 0は累積平均。直近の指定秒数に満たない場合は表示しない。 */
export function estimatedDpsAt(
  points: Point[],
  elapsed: number,
  windowSec: DpsWindow,
): number | null {
  if (elapsed < (windowSec || 1)) return null;
  const seconds = windowSec || elapsed;
  const damage = damageBetween(points, elapsed - seconds, elapsed);
  return damage === null ? null : damage / seconds;
}

/** 再生位置に対応する累積平均。各記録の終了後はその記録の最終平均で固定する。 */
export function playbackDps(points: Point[], elapsed: number): number | null {
  const end = points.at(-1)?.[0];
  if (end === undefined) return null;
  // 録画時刻から計測開始時刻を引いた際の誤差をHP一覧と同様に吸収する。
  return elapsed >= end - 1e-9 ? averageDps(end) : estimatedDpsAt(points, elapsed, 0);
}

/** 毎秒と、端数を含む終了時刻で計算。 */
export function dpsSeries(points: Point[], windowSec: DpsWindow): Point[] {
  const end = points.at(-1)?.[0] ?? 0;
  const result: Point[] = [];
  for (let second = windowSec || 1; second <= Math.ceil(end); second++) {
    const t = Math.min(second, end);
    const dps = estimatedDpsAt(points, t, windowSec);
    if (dps !== null) result.push([t, dps]);
  }
  return result;
}

/** バースト以外は残りの総ダメージを合計秒数で割り、短い区間の過大評価を避ける。 */
export function burstBreakdown(points: Point[]) {
  const end = points.at(-1)?.[0] ?? 0;
  let outsideSeconds = end;
  let outsideDamage = DUMMY_HP;
  const bursts = burstWindows(end).map(([start, stop]) => {
    const seconds = stop - start;
    const damage = damageBetween(points, start, stop);
    if (damage === null) throw new Error('バースト区間のHPが取得できません。');
    outsideSeconds -= seconds;
    outsideDamage -= damage;
    return { start, seconds, dps: damage / seconds };
  });
  return { bursts, outside: outsideSeconds > 0 ? outsideDamage / outsideSeconds : null };
}
