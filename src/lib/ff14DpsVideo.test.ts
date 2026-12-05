import { describe, expect, it } from 'vitest';

import {
  elapsedToVideo,
  measurementPhase,
  recordingToVideo,
  timelinePercent,
  videoToElapsed,
  type VideoTimeline,
} from './ff14DpsVideo';

const timeline: VideoTimeline = {
  durationSec: 289.53,
  startSec: 7.19,
  lastHpChangeSec: 279.946,
  resetSec: 281.514,
  offsetSec: 0,
};

describe('videoToElapsed / elapsedToVideo', () => {
  it('計測開始を0秒とした経過時間と、再生位置を相互に変換する', () => {
    expect(videoToElapsed(7.19, timeline)).toBeCloseTo(0);
    expect(videoToElapsed(100, timeline)).toBeCloseTo(92.81);
    expect(elapsedToVideo(92.81, timeline)).toBeCloseTo(100);
  });

  it('開始前の再生位置は負の経過時間になる', () => {
    expect(videoToElapsed(0, timeline)).toBeCloseTo(-7.19);
  });

  it('YouTubeでのずれ（offsetSec）を補正する', () => {
    const shifted = { ...timeline, offsetSec: 0.25 };
    expect(videoToElapsed(7.44, shifted)).toBeCloseTo(0);
    expect(elapsedToVideo(0, shifted)).toBeCloseTo(7.44);
    expect(recordingToVideo(281.514, shifted)).toBeCloseTo(281.764);
  });

  it('再生位置は0秒未満にしない', () => {
    expect(elapsedToVideo(-10, timeline)).toBe(0);
    expect(recordingToVideo(0.1, { ...timeline, offsetSec: -0.5 })).toBe(0);
  });
});

describe('measurementPhase', () => {
  it.each([
    [0, 'before'],
    [7.189, 'before'],
    [7.19, 'measuring'],
    [281.513, 'measuring'],
    [281.514, 'after'],
    [289, 'after'],
  ] as const)('%f秒は %s', (videoSec, phase) => {
    expect(measurementPhase(videoSec, timeline)).toBe(phase);
  });

  it('offsetSec を引いた録画の時刻で判定する', () => {
    expect(measurementPhase(7.3, { ...timeline, offsetSec: 0.2 })).toBe('before');
  });
});

describe('timelinePercent', () => {
  it('録画の長さに対する位置を0〜100%で返す', () => {
    expect(timelinePercent(0, timeline)).toBe(0);
    expect(timelinePercent(289.53, timeline)).toBe(100);
    expect(timelinePercent(144.765, timeline)).toBeCloseTo(50);
  });

  it('範囲外は端にそろえ、長さが0なら0を返す', () => {
    expect(timelinePercent(-1, timeline)).toBe(0);
    expect(timelinePercent(500, timeline)).toBe(100);
    expect(timelinePercent(10, { ...timeline, durationSec: 0 })).toBe(0);
  });
});
