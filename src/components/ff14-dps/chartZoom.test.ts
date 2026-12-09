import { describe, expect, it } from 'vitest';

import { panRange, zoomRange } from './chartZoom';

describe('zoomRange', () => {
  it('全体から2倍にすると中央の半分を表示する', () => {
    expect(zoomRange({ start: 0, end: 100 }, 2)).toEqual({ start: 25, end: 75 });
  });

  it('今の範囲の中心を保つ', () => {
    expect(zoomRange({ start: 40, end: 60 }, 10)).toEqual({ start: 45, end: 55 });
  });

  it('端からはみ出す場合は内側へ寄せる', () => {
    expect(zoomRange({ start: 0, end: 50 }, 1)).toEqual({ start: 0, end: 100 });
    expect(zoomRange({ start: 80, end: 100 }, 2)).toEqual({ start: 50, end: 100 });
  });

  it('1未満の倍率は1倍として扱う', () => {
    expect(zoomRange({ start: 10, end: 20 }, 0)).toEqual({ start: 0, end: 100 });
  });
});

describe('panRange', () => {
  it('幅を保ったまま動かす', () => {
    expect(panRange({ start: 20, end: 40 }, 0.5)).toEqual({ start: 30, end: 50 });
    expect(panRange({ start: 20, end: 40 }, -0.5)).toEqual({ start: 10, end: 30 });
  });

  it('端で止める', () => {
    expect(panRange({ start: 70, end: 90 }, 1)).toEqual({ start: 80, end: 100 });
    expect(panRange({ start: 5, end: 25 }, -1)).toEqual({ start: 0, end: 20 });
  });

  it('全体を表示しているときは動かさない', () => {
    expect(panRange({ start: 0, end: 100 }, 0.5)).toBeNull();
  });

  it('端に着いていて動かないときは null', () => {
    expect(panRange({ start: 80, end: 100 }, 0.5)).toBeNull();
    expect(panRange({ start: 0, end: 20 }, -0.5)).toBeNull();
    expect(panRange({ start: 20, end: 40 }, 0)).toBeNull();
  });
});
