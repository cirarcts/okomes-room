import { describe, expect, it } from 'vitest';

import {
  displayedElapsed,
  elapsedToVideo,
  hpSnapshot,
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

describe('displayedElapsed', () => {
  it('計測前は0', () => {
    expect(displayedElapsed(0, timeline)).toBe(0);
    expect(displayedElapsed(7.189, timeline)).toBe(0);
  });

  it('計測中は開始からの経過秒', () => {
    expect(displayedElapsed(7.19, timeline)).toBeCloseTo(0);
    expect(displayedElapsed(100, timeline)).toBeCloseTo(92.81);
  });

  it('計測の後はリセットまでの時間で止める', () => {
    expect(displayedElapsed(281.514, timeline)).toBeCloseTo(274.324);
    expect(displayedElapsed(289, timeline)).toBeCloseTo(274.324);
  });

  it('offsetSec を引いた録画の時刻で求める', () => {
    expect(displayedElapsed(7.39, { ...timeline, offsetSec: 0.2 })).toBe(0);
    expect(displayedElapsed(100.2, { ...timeline, offsetSec: 0.2 })).toBeCloseTo(92.81);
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

describe('hpSnapshot', () => {
  const series = [
    {
      id: 'a',
      points: [
        [0, 100],
        [10, 80],
        [20, 50],
        [30, 0],
      ] as [number, number][],
    },
    {
      id: 'b',
      points: [
        [0, 100],
        [15, 70],
        [40, 0],
      ] as [number, number][],
    },
  ];

  it('同じ経過時間のHP%と、再生中の記録との差を返す', () => {
    expect(hpSnapshot(series, 16, 'b')).toEqual([
      { id: 'a', hp: 80, finished: false, diff: 10 },
      { id: 'b', hp: 70, finished: false, diff: null },
    ]);
  });

  it('開始直後は100%', () => {
    expect(hpSnapshot(series, 0, 'a').map((e) => e.hp)).toEqual([100, 100]);
  });

  it('リセットの時刻ちょうどから削り切った扱いにする', () => {
    const [a, b] = hpSnapshot(series, 30, 'b');
    expect(a).toEqual({ id: 'a', hp: 0, finished: true, diff: -70 });
    expect(b.finished).toBe(false);
  });

  it('再生中の記録が終了しても、ほかの記録は経過時間に合わせて更新する', () => {
    const [a, b] = hpSnapshot(series, 30 - 1e-12, 'a');
    expect(a).toEqual({ id: 'a', hp: 0, finished: true, diff: null });
    expect(b).toEqual({ id: 'b', hp: 70, finished: false, diff: 70 });
    expect(hpSnapshot(series, 39.999, 'a')[1].finished).toBe(false);
    expect(hpSnapshot(series, 40, 'a')[1].finished).toBe(true);
  });

  it('全員が削り切った後', () => {
    expect(hpSnapshot(series, 100, 'a').every((e) => e.finished && e.hp === 0)).toBe(true);
  });

  it('差は小数第1位に丸める', () => {
    const s = [
      {
        id: 'x',
        points: [
          [0, 100],
          [1, 75.3],
          [9, 0],
        ] as [number, number][],
      },
      {
        id: 'y',
        points: [
          [0, 100],
          [1, 75.1],
          [9, 0],
        ] as [number, number][],
      },
    ];
    expect(hpSnapshot(s, 2, 'y')[0].diff).toBe(0.2);
  });

  it('再生中の記録が一覧にない場合は差を出さない', () => {
    expect(hpSnapshot(series, 16, 'zzz').map((e) => e.diff)).toEqual([null, null]);
  });
});
