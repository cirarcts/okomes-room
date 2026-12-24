import { describe, expect, it } from 'vitest';

import { followRange, panRange, zoomRange } from './chartZoom';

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

describe('followRange', () => {
  it('中央固定は先頭と末尾では範囲をはみ出さない', () => {
    expect(followRange('center', 4, 10, 320)).toEqual({ start: 0, end: 25 });
    expect(followRange('center', 4, 160, 320)).toEqual({ start: 37.5, end: 62.5 });
    expect(followRange('center', 4, 321, 320)).toEqual({ start: 75, end: 100 });
  });
  it('ページの境界で送り、末尾や巻き戻しでも再生位置を含める', () => {
    expect(followRange('page', 4, 79.99, 320)).toEqual({ start: 0, end: 25 });
    expect(followRange('page', 4, 80, 320)).toEqual({ start: 25, end: 50 });
    expect(followRange('page', 4, 320, 320)).toEqual({ start: 75, end: 100 });
    expect(followRange('page', 16, 40, 320)).toEqual({ start: 12.5, end: 18.75 });
  });
  it('オフ、全体表示、計測区間外、系列なしでは表示位置を指定しない', () => {
    expect(followRange('off', 2, 25, 100)).toBeNull();
    expect(followRange('center', 1, 25, 100)).toBeNull();
    expect(followRange('center', 2, null, 100)).toBeNull();
    expect(followRange('page', 2, 25, 0)).toBeNull();
  });
});
