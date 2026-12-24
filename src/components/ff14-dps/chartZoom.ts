/**
 * グラフの拡大と移動の計算。範囲は軸全体に対する百分率（0〜100）で表す。
 * ECharts の dataZoom の start / end と同じ表し方。
 */
export interface ZoomRange {
  start: number;
  end: number;
}

/** ＋−ボタンで切り替える倍率 */
export const ZOOM_LEVELS = [1, 2, 4, 8, 16] as const;

const EPSILON = 1e-6;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** 今の範囲の中心を保ったまま、指定の倍率の範囲にする。端からはみ出す分は内側へ寄せる。 */
export function zoomRange(current: ZoomRange, level: number): ZoomRange {
  const span = 100 / Math.max(level, 1);
  const center = (current.start + current.end) / 2;
  const start = clamp(center - span / 2, 0, 100 - span);
  return { start, end: start + span };
}

/**
 * 範囲を幅のまま動かす。fraction は今の幅に対する移動量（正で値の大きい側へ）。
 * 全体を表示しているときや、端に着いていて動かないときは null を返す
 * （呼び出し側はそのときページのスクロールを妨げない）。
 */
export function panRange(current: ZoomRange, fraction: number): ZoomRange | null {
  const span = current.end - current.start;
  if (span >= 100 - EPSILON) return null;
  const start = clamp(current.start + fraction * span, 0, 100 - span);
  if (Math.abs(start - current.start) < EPSILON) return null;
  return { start, end: start + span };
}

export const FOLLOW_MODES = ['center', 'page', 'off'] as const;
export type FollowMode = (typeof FOLLOW_MODES)[number];

/** 時間軸だけを追従させる。ページの境界は計測開始を起点とし、シーク時も同じ範囲を返す。 */
export function followRange(
  mode: FollowMode,
  level: number,
  cursor: number | null,
  duration: number,
): ZoomRange | null {
  if (mode === 'off' || level <= 1 || cursor === null || duration <= 0) return null;
  const fraction = clamp(cursor / duration, 0, 1);
  const span = 100 / level;
  const target =
    mode === 'center' ? fraction * 100 - span / 2 : Math.floor(fraction * level) * span;
  const start = clamp(target, 0, 100 - span);
  return { start, end: start + span };
}
