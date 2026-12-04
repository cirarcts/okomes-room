/**
 * FF14 DPS Analyzer：YouTubeの録画の再生位置と、解析結果の時刻を対応させる。
 *
 * 時刻は3種類ある。
 * - 録画の時刻：元の録画ファイルの先頭からの秒（解析結果の events はこれ）
 * - YouTubeの時刻：埋め込みプレイヤーの再生位置。録画の時刻 + offsetSec
 * - 経過時間：計測開始からの秒（グラフの横軸）
 */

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

/** 録画の時刻を、タイムラインのバー上の位置（0〜100%）にする。 */
export function timelinePercent(recordingSec: number, timeline: VideoTimeline): number {
  if (timeline.durationSec <= 0) return 0;
  return Math.min(100, Math.max(0, (recordingSec / timeline.durationSec) * 100));
}
