/**
 * FF14 DPS Analyzer：YouTubeの録画の再生位置と、解析結果の時刻を対応させる。
 *
 * 時刻は3種類ある。
 * - 録画の時刻：元の録画ファイルの先頭からの秒（解析結果の events はこれ）
 * - YouTubeの時刻：埋め込みプレイヤーの再生位置。録画の時刻 + offsetSec
 * - 経過時間：計測開始からの秒（グラフの横軸）
 */

import { hpAt } from './ff14Dps';

export interface VideoTimeline {
  /** 録画の長さ（秒） */
  durationSec: number;
  startSec: number;
  lastHpChangeSec: number;
  resetSec: number;
  /** YouTubeの時刻 − 録画の時刻。アップロード後に変換でずれた場合の補正（通常は0） */
  offsetSec: number;
}

export type MeasurementPhase = 'before' | 'measuring' | 'after';

/** YouTubeの再生位置を、計測開始からの経過時間にする（開始前は負の値）。 */
export function videoToElapsed(videoSec: number, timeline: VideoTimeline): number {
  return videoSec - timeline.offsetSec - timeline.startSec;
}

/** 計測開始からの経過時間を、YouTubeの再生位置にする（0秒未満にはしない）。 */
export function elapsedToVideo(elapsedSec: number, timeline: VideoTimeline): number {
  return Math.max(0, elapsedSec + timeline.startSec + timeline.offsetSec);
}

/** 録画の時刻（events の値）を、YouTubeの再生位置にする。 */
export function recordingToVideo(recordingSec: number, timeline: VideoTimeline): number {
  return Math.max(0, recordingSec + timeline.offsetSec);
}

/** 再生位置が、計測の前・計測中・計測の後のどれにあたるか。リセットの瞬間からは「後」。 */
export function measurementPhase(videoSec: number, timeline: VideoTimeline): MeasurementPhase {
  const recordingSec = videoSec - timeline.offsetSec;
  if (recordingSec < timeline.startSec) return 'before';
  if (recordingSec < timeline.resetSec) return 'measuring';
  return 'after';
}

/**
 * 計測状況に出す経過時間。計測前は0、計測中は開始からの経過秒、
 * 計測の後はリセットまでの時間（計測時間）で止める。
 */
export function displayedElapsed(videoSec: number, timeline: VideoTimeline): number {
  const measured = timeline.resetSec - timeline.startSec;
  return Math.min(measured, Math.max(0, videoToElapsed(videoSec, timeline)));
}

/** 録画の時刻を、タイムラインのバー上の位置（0〜100%）にする。 */
export function timelinePercent(recordingSec: number, timeline: VideoTimeline): number {
  if (timeline.durationSec <= 0) return 0;
  return Math.min(100, Math.max(0, (recordingSec / timeline.durationSec) * 100));
}

export interface HpSnapshotEntry {
  id: string;
  /** その経過時間に表示されていたHP%（削り切った後は0） */
  hp: number;
  /** 削り切ってリセットされた後か */
  finished: boolean;
  /** 再生中の記録とのHP%の差（この記録 − 再生中の記録）。再生中の記録自身は null。負なら先行。 */
  diff: number | null;
}

/**
 * 同じ経過時間における、各記録のHP%を並べる（再生中の記録との比較用）。
 * series の点は toHpSeries の結果（[0, 100] から始まり [リセット, 0] で終わる）。
 */
export function hpSnapshot(
  series: readonly { id: string; points: readonly (readonly [number, number])[] }[],
  elapsedSec: number,
  currentId: string,
): HpSnapshotEntry[] {
  const read = (points: readonly (readonly [number, number])[]) => {
    const last = points[points.length - 1];
    // 録画時刻の引き算で生じる浮動小数点誤差を吸収する。
    if (last && elapsedSec >= last[0] - 1e-9) return { hp: 0, finished: true };
    return { hp: hpAt(points, elapsedSec) ?? 100, finished: false };
  };
  const current = series.find((s) => s.id === currentId);
  const currentHp = current ? read(current.points).hp : null;
  return series.map((s) => {
    const { hp, finished } = read(s.points);
    const diff =
      s.id === currentId || currentHp === null ? null : Math.round((hp - currentHp) * 10) / 10;
    return { id: s.id, hp, finished, diff };
  });
}
