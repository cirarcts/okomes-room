"""HP表示を正とし、短い欠測だけをダメージとバーで相互検算する。"""

from dataclasses import replace
from itertools import pairwise

import numpy as np
from numpy.typing import NDArray

from .battle_log import Hit
from .hp_reader import MIN_CONFIDENCE, HpPoint, HpSeries

Vector = NDArray[np.float64]
DAMAGE_PER_POINT = 94_150  # 木人の最大HP 9,415,000の1%
BAR_ERROR = 0.35  # 1080相当の1px（約0.29ポイント）と表示の丸め
MAX_GAP_SEC = 4.0


def reject_rebounds(
    times: Vector,
    values: Vector,
    confidence: Vector,
    fraction: Vector,
    series: HpSeries,
    hits: list[Hit],
) -> Vector:
    """誤って低い値を固定すると以後の正常な値が全て消えるため、単調化前に再検査。"""
    filtered = confidence.copy()
    bar = 100 * fraction
    start, reset = series.start_index, series.reset_index
    # 開始フレームと、その確定に使った直後のフレームを保護する。
    for i in range(start + 2, reset - 1):
        if confidence[i] < MIN_CONFIDENCE or values[i] != values[i + 1]:
            continue
        if not 0 <= values[i] < bar[i] - 0.2:
            continue
        end = min(reset, int(np.searchsorted(times, times[i] + 1.3)))
        future = slice(i + 1, end)
        # 後続の文字がバーと一致し、現在の読み取りより明確に高いことを要求する。
        restored = values[future]
        ok = (
            (confidence[future] >= MIN_CONFIDENCE)
            & (restored >= values[i] + 0.4 - 1e-6)
            & (restored < 100)
            & (np.abs(bar[future] - restored) <= BAR_ERROR)
        )
        if ok.sum() < 4:
            continue
        levels, counts = np.unique(restored[ok], return_counts=True)
        if counts.max() < 4:
            continue
        level = levels[counts.argmax()]
        # バーのアニメーション中の短い逆転で、強く読めた初撃を取り消さない。
        support = ok & (restored == level)
        if confidence[i] >= 0.8 and confidence[future][support].max() < confidence[i]:
            continue
        # 近いダメージのログがあっても、0.5秒後以降も高い残量が続くなら
        # 別の攻撃の可能性があるため、文字とバーを優先する。
        damage = sum(
            h.damage for h in hits if times[i] - 1 <= h.time <= times[i] + 0.08
        )
        delayed = support & (times[future] >= times[i] + 0.5)
        if (
            abs(damage / DAMAGE_PER_POINT - (level - values[i])) > 0.1
            or delayed.sum() >= 4
        ):
            filtered[i] = 0
    return filtered


def fill_gaps(
    series: HpSeries,
    times: Vector,
    values: Vector,
    confidence: Vector,
    fraction: Vector,
    hits: list[Hit],
    uncertain: list[float],
) -> tuple[HpSeries, list[HpPoint], list[float]]:
    """欠測を挟む実測値がログと一致し、途中にバーの裏付けがある場合だけ推定点を追加。"""
    points = series.points
    if not hits:
        return series, [], []
    added, review = [], []
    bar = 100 * fraction
    for before, after in pairwise(points):
        if after.time - before.time < 0.7:
            continue
        # 直前の変化点からではなく、同じ値を最後に確認した時刻から数える。
        left, right = np.searchsorted(times, [before.time, after.time])
        valid = (
            (values[left:right] == before.percent)
            & (confidence[left:right] >= MIN_CONFIDENCE)
            & (np.abs(bar[left:right] - before.percent) <= BAR_ERROR)
        )
        if not valid.any():
            continue
        start = times[left + np.flatnonzero(valid)[-1]]
        if after.time - start < 0.7:
            continue
        interval = [h for h in hits if start < h.time < after.time]
        if len(interval) < 2:
            continue
        total = sum(h.damage for h in interval) / DAMAGE_PER_POINT
        # 前後の0.1%刻みの丸めを許す。DoTやログ欠落による差を他の攻撃に配分しない。
        if (
            after.time - start > MAX_GAP_SEC
            or any(start <= t <= after.time for t in uncertain)
            or abs(total - (before.percent - after.percent)) >= 0.1
            or len(interval) != 2
        ):
            review.append(round(after.time, 3))
            continue
        first, second = interval
        estimate = round(before.percent - first.damage / DAMAGE_PER_POINT, 1)
        if not after.percent < estimate < before.percent:
            continue
        # バーの減少アニメーション後、次の攻撃より前に同じ残量が6フレーム続くか。
        a, b = np.searchsorted(times, [first.time + 0.3, second.time])
        plateau = bar[a:b]
        if len(plateau) >= 6:
            windows = np.lib.stride_tricks.sliding_window_view(plateau, 6)
            stable = (np.ptp(windows, axis=1) == 0) & (
                np.abs(windows[:, 0] - estimate) <= BAR_ERROR
            )
            distinct = (windows[:, 0] < before.percent - BAR_ERROR) & (
                windows[:, 0] > after.percent + BAR_ERROR
            )
            if (stable & distinct).any():
                added.append(HpPoint(first.time, estimate))
                continue
        review.append(round(after.time, 3))
    return (
        replace(series, points=sorted(points + added, key=lambda p: p.time)),
        added,
        review,
    )
