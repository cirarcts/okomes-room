"""木人のターゲットバー（HP%の文字とHPバー）から、HPの時系列を読み取る。

動画のデコードには依存しない純粋な処理だけを置く（単体テストの対象）。
座標は PS5 の 1920x1080 録画・既定のHUD配置を前提とする。
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

# --- HUD の座標（1920x1080） -------------------------------------------------

# HP%の文字の切り出し範囲。文字は左詰めで「DD.D%」または「D.D%」と表示される。
TEXT_Y0, TEXT_Y1 = 876, 888
TEXT_X0 = 827
GLYPH_WIDTH = 7
# 「DD.D%」の各数字の左端（TEXT_X0 からの距離）
WIDE_DIGIT_OFFSETS = (0, 7, 18)
# 「D.D%」（1%未満）の小数の数字の左端の候補。数字によって1px程度ずれる。
NARROW_DECIMAL_OFFSETS = (9, 10, 11, 12)
TEXT_X1 = TEXT_X0 + max(WIDE_DIGIT_OFFSETS[-1], NARROW_DECIMAL_OFFSETS[-1]) + GLYPH_WIDTH

# HPバー。中央の2行（y=889, 890）だけを使う。
BAR_Y0, BAR_Y1 = 889, 891
BAR_X0, BAR_X1 = 825, 1170

# --- 判定のしきい値 -----------------------------------------------------------

# バーの「残っているHP」の色（明るいピンク）と「削れた部分」の色（暗い赤）
FILLED_MIN_R, FILLED_MIN_G = 170, 120
EMPTY_R_RANGE, EMPTY_MAX_G = (55, 110), 45
# バーの列のうち、この割合がどちらかの色ならバーが表示されているとみなす
BAR_PRESENT_RATIO = 0.9
# この割合以上ならHP満タン（%の文字の代わりに「Lv100」が表示される）
FULL_FRACTION = 0.995
# 数字の照合の信頼度（正規化相互相関）の下限
MIN_CONFIDENCE = 0.6
# バーは減少アニメーションで%表示より遅れるため、%表示がバーを超えることはない。
# バー1px（約0.29%）ぶんの余裕を持たせる。
BAR_LAG_TOLERANCE = 0.35
# バーの遅れの上限。サンプルでは最大2.3%だった。これより%表示が低ければ、桁の読み落としとみなす。
BAR_LAG_MAX = 5.0


@dataclass(frozen=True)
class HpPoint:
    """HP%が変わった時刻と、変わった後の値。"""

    time: float
    percent: float


@dataclass(frozen=True)
class HpSeries:
    start_index: int
    reset_index: int
    points: list[HpPoint]
    rejected_frames: int


def bar_fraction(bar: NDArray[np.uint8]) -> NDArray[np.float64]:
    """HPバーの残量（0〜1）をフレームごとに求める。バーが見えないフレームは NaN。

    bar: (フレーム数, 行, BAR_X1 - BAR_X0, RGB)
    """
    row = bar.astype(np.float64).mean(axis=1)
    r, g = row[..., 0], row[..., 1]
    filled = (r > FILLED_MIN_R) & (g > FILLED_MIN_G)
    empty = (r > EMPTY_R_RANGE[0]) & (r < EMPTY_R_RANGE[1]) & (g < EMPTY_MAX_G)
    present = (filled | empty).mean(axis=1) > BAR_PRESENT_RATIO
    fraction = filled.sum(axis=1) / bar.shape[2]
    return np.where(present, fraction, np.nan)


def detect_fight(fraction: NDArray[np.float64]) -> tuple[int, int]:
    """戦闘の開始（HPが100%を下回った最初のフレーム）と、リセット（100%に戻ったフレーム）を返す。

    バーが見えないフレーム（NaN）は、減っているとも満タンとも判定しない。
    エフェクトなどでバーが一瞬隠れても、リセットと誤認しないため。
    """
    observed = ~np.isnan(fraction)
    damaged = np.flatnonzero(observed & (fraction < FULL_FRACTION))
    if damaged.size == 0:
        raise ValueError("HPが減った区間が見つかりません")
    start = int(damaged[0])
    full = observed & (fraction >= FULL_FRACTION)
    after = np.flatnonzero(full[start:])
    if after.size == 0:
        raise ValueError("HPのリセット（100%への復帰）が見つかりません")
    return start, start + int(after[0])


def _glyph(text: NDArray[np.float64], offset: int) -> NDArray[np.float64]:
    return text[..., offset : offset + GLYPH_WIDTH]


def build_templates(
    text: NDArray[np.float64], fraction: NDArray[np.float64]
) -> NDArray[np.float64]:
    """十の位の数字を、バーから見積もった値でラベル付けし、0〜9の見本を作る。

    バーは±1%程度ずれるため、一の位が中央付近（2〜8）のフレームだけを使う。
    text: (フレーム数, 高さ, 幅) の赤チャンネル（TEXT_X0 起点）
    """
    percent = fraction * 100
    valid = ~np.isnan(percent) & (percent > 1.5) & (percent < 99)
    reliable = valid & (np.abs(percent % 10 - 5) < 3.5)
    tens = np.floor(percent / 10)
    templates = []
    for digit in range(10):
        frames = np.flatnonzero(reliable & (tens == digit))
        if frames.size == 0:
            raise ValueError(f"数字 {digit} の見本を作れません（HPの範囲が足りません）")
        templates.append(np.median(_glyph(text[frames], WIDE_DIGIT_OFFSETS[0]), axis=0))
    return np.stack(templates)


def _normalize(x: NDArray[np.float64]) -> NDArray[np.float64]:
    centered = x - x.mean(axis=(-2, -1), keepdims=True)
    norm = np.sqrt((centered**2).sum(axis=(-2, -1), keepdims=True))
    return centered / np.where(norm < 1e-9, 1.0, norm)


def classify(
    glyphs: NDArray[np.float64], templates: NDArray[np.float64]
) -> tuple[NDArray[np.int64], NDArray[np.float64]]:
    """各グリフを最も相関の高い数字に分類し、(数字, 信頼度) を返す。"""
    corr = np.einsum("nhw,khw->nk", _normalize(glyphs), _normalize(templates))
    return corr.argmax(axis=1), corr.max(axis=1)


def read_percent(
    text: NDArray[np.float64], templates: NDArray[np.float64]
) -> tuple[NDArray[np.float64], NDArray[np.float64]]:
    """HP%の文字を読む。2桁形式と1%未満の形式のうち、信頼度の高い方を採る。"""
    wide = [classify(_glyph(text, o), templates) for o in WIDE_DIGIT_OFFSETS]
    wide_value = wide[0][0] * 10 + wide[1][0] + wide[2][0] / 10
    wide_conf = np.minimum.reduce([c for _, c in wide])

    ones, ones_conf = classify(_glyph(text, WIDE_DIGIT_OFFSETS[0]), templates)
    decimals = [classify(_glyph(text, o), templates) for o in NARROW_DECIMAL_OFFSETS]
    dec_conf = np.stack([c for _, c in decimals])
    best = dec_conf.argmax(axis=0)
    columns = np.arange(text.shape[0])
    dec_digit = np.stack([d for d, _ in decimals])[best, columns]
    narrow_value = ones + dec_digit / 10
    # 「D.D%」は1%未満でだけ表示される（先頭は必ず0）。
    # それ以外を候補にすると、2桁形式の一部が隠れたときに 60.x を 6.x と誤読しうる。
    narrow_conf = np.where(
        ones == 0, np.minimum(ones_conf, dec_conf[best, columns]), -np.inf
    )

    use_wide = wide_conf >= narrow_conf
    return (
        np.round(np.where(use_wide, wide_value, narrow_value), 1),
        np.where(use_wide, wide_conf, narrow_conf),
    )


def clean_series(
    times: NDArray[np.float64],
    percent: NDArray[np.float64],
    confidence: NDArray[np.float64],
    fraction: NDArray[np.float64],
    start: int,
    reset: int,
) -> HpSeries:
    """読み取り値から外れ値を除き、HP%が変わった時点だけの時系列にする。

    採用する条件：信頼度が十分・次のフレームと同じ値・バーが見えている・バーの値を超えず、
    遅れの上限より離れない・直前の採用値以下。
    エフェクトや文字の重なりで読めないフレームは捨て、前後の値でつなぐ。
    """
    points: list[HpPoint] = []
    last = 100.0
    rejected = 0
    bar_percent = fraction * 100
    for i in range(start, reset):
        value = float(percent[i])
        stable = i + 1 < reset and percent[i + 1] == percent[i]
        if (
            confidence[i] < MIN_CONFIDENCE
            or not stable
            # バーが見えないと下の検算ができないため、その間の読み取りは使わない
            or np.isnan(bar_percent[i])
            or value > bar_percent[i] + BAR_LAG_TOLERANCE
            or value < bar_percent[i] - BAR_LAG_MAX
            or value > last + 1e-6
        ):
            rejected += 1
            continue
        if value < last - 1e-6:
            points.append(HpPoint(time=float(times[i]), percent=value))
            last = value
    if not points:
        raise ValueError("HP%を読み取れたフレームがありません")
    return HpSeries(start_index=start, reset_index=reset, points=points, rejected_frames=rejected)
