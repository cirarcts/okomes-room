"""4K・日本語Battleタブ（15行）の新着行を追跡。画像や発言は出力しない。"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from numpy.typing import NDArray

Image = NDArray[np.uint8]

# ログの既定の位置と大きさ（4K基準）
LOG_Y0 = 1600
LOG_ROWS = 15
ROW_HEIGHT = 26
LOG_WIDTH = 800
# 判定ごとの「木人に」の開始位置（px、4K基準）。「クリティカル！」などの長さだけ右にずれる。
# オートアタックは「（名前）の攻撃」の後に続くため、名前の幅で数pxずれる。
KIND_X = {
    "normal": (146, 240),
    "critical": (274, 368),
    "directHit": (310, 404),
    "criticalDirectHit": (433, 526),
}
SKILL_TOLERANCE_X = 4
AUTO_TOLERANCE_X = 12
# 判定の位置の間隔は最小36pxのため、その半分以上のずれは隣の判定と区別できない
MAX_OFFSET_X = 16
# 行は26px間隔で並ぶため、半行を超えるずれは隣の行と区別できない
MAX_OFFSET_Y = 12


@dataclass
class LogLine:
    time: float
    samples: list[Image] = field(default_factory=list)


def _normalize(a: np.ndarray) -> np.ndarray:
    centered = a.astype(np.float32)
    centered -= centered.mean(axis=-1, keepdims=True)
    return centered / np.maximum(np.linalg.norm(centered, axis=-1, keepdims=True), 1e-6)


class ScrollTracker:
    """既存の行を除き、発光対策でスクロール後も同じ行を複数回採取する。"""

    def __init__(self) -> None:
        self.lines: list[LogLine] = []
        self.visible: list[LogLine] = []
        self.previous: np.ndarray | None = None
        self.last_time = -np.inf

    def observe(self, time: float, image: Image) -> None:
        rows = image.reshape(LOG_ROWS, ROW_HEIGHT, LOG_WIDTH)
        features = _normalize(rows[:, 4:22:2, 110:570:2].reshape(15, -1))
        if self.previous is not None:
            similarity = self.previous @ features.T
            scores = [np.median(similarity.diagonal(-n)) for n in range(10)]
            shift = int(np.argmax(scores))
            if scores[shift] < 0.8:
                # スクロール中は次のサンプルを待つ。長く途切れた場合は再同期。
                if time - self.last_time > 1:
                    self.previous = None
                    self.visible.clear()
                return
            new_lines = [LogLine(time) for _ in range(shift)]
            self.lines.extend(new_lines)
            self.visible = (self.visible + new_lines)[-15:]
            for line, row in zip(reversed(self.visible), reversed(rows)):
                n = len(line.samples)
                if n < 4 and time - line.time >= (0, 0.33, 1, 2)[n]:
                    line.samples.append(row.copy())
        self.previous = features
        self.last_time = time


@dataclass(frozen=True)
class Hit:
    time: float
    damage: int
    target_x: int | None = field(default=None, compare=False)
    """「木人に」の開始位置（px、4K基準）。読み取りごとに割れた場合は None。"""


def _templates() -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """4K録画から採った数字、木人に＋攻撃種別、ダメージの輝度見本（10階調）。"""

    lines = iter(Path(__file__).with_name("log_templates.txt").read_text().splitlines())
    glyphs = {}
    for key in lines:
        glyphs[key] = [int(c) for _ in range(18) for c in next(lines)]
    return (
        _normalize(np.array([glyphs[str(i)] for i in range(10)])),
        _normalize(np.array([glyphs["physical"], glyphs["magic"]])),
        _normalize(np.array(glyphs["damage"])),
    )


def _windows(row: Image, width: int) -> np.ndarray:
    windows = np.lib.stride_tricks.sliding_window_view(row[3:21], width, axis=1)
    return _normalize(windows.transpose(1, 0, 2).reshape(-1, 18 * width))


def _find_target(row: Image, targets: np.ndarray) -> int | None:
    """「木人に＋攻撃種別」の開始位置を返す。"""
    # 攻撃の種類やクリティカル表示で桁の開始位置が変わる。
    scores = (_windows(row[:, 120:688], 73) @ targets.T).max(axis=1)
    pos = int(scores.argmax())
    return 120 + pos if scores[pos] >= 0.70 else None


def locate_offset_x(hits: list[Hit]) -> int:
    """ログの既定の位置からの横のずれ（px、4K基準）を返す。

    名前の幅に左右されないスキルの行が、既定の位置に最も多く一致するずれを選ぶ。
    同数なら既定の位置に近い方を選び、1行も一致しなければ0を返す。
    """
    skills = {skill for skill, _ in KIND_X.values()}

    def count(offset: int) -> int:
        return sum(h.target_x is not None and h.target_x - offset in skills for h in hits)

    return max(sorted(range(-MAX_OFFSET_X, MAX_OFFSET_X + 1), key=abs), key=count)


def classify(x: int | None, offset_x: int = 0) -> str | None:
    """「木人に」の開始位置から判定を決める。"""
    if x is None:
        return None
    x -= offset_x
    for kind, (skill, auto) in KIND_X.items():
        if abs(x - skill) <= SKILL_TOLERANCE_X or abs(x - auto) <= AUTO_TOLERANCE_X:
            return kind
    return None


def count_kinds(hits: list[Hit], offset_x: int) -> dict[str, int]:
    """判定ごとの件数。各ヒットを1つの分類だけに数える。"""
    counts = {kind: 0 for kind in KIND_X} | {"unclassified": 0}
    for hit in hits:
        counts[classify(hit.target_x, offset_x) or "unclassified"] += 1
    return counts


def _read(
    row: Image, digits: np.ndarray, targets: np.ndarray, suffix: np.ndarray
) -> int | None:
    x = _find_target(row, targets)
    if x is None:
        return None
    start = x + 73
    value = 0
    for n in range(7):
        x = start + round(n * 13.4)
        # サブピクセル配置の丸めと、数字ごとの字幅差を吸収。
        matches = (_windows(row[:, x : x + 18], 12) @ digits.T).max(axis=0)
        second, best = np.sort(matches)[-2:]
        if best < 0.79:
            break
        if best - second < 0.045:
            return None
        value = 10 * value + int(matches.argmax())
    else:
        return None
    if not 4 <= n <= 6 or value < 1000:
        return None
    # 数字を途中まで読んだ結果や、括弧内のボーナス率を採用しない。
    end = start + round(n * 13.4)
    for offset in (0, 56, 70):
        x = end + offset
        if (
            x + 78 <= row.shape[1]
            and (_windows(row[:, x - 2 : x + 78], 70) @ suffix).max() >= 0.70
        ):
            return value
    return None


def crop_log(luma: Image, offset_y: int = 0) -> Image:
    """4Kフレームの輝度からログの範囲を切り出す。"""
    y0 = LOG_Y0 + offset_y
    return luma[y0 : y0 + LOG_ROWS * ROW_HEIGHT, :LOG_WIDTH]


def crop_search_region(luma: Image) -> Image:
    """位置の推定用に、既定の範囲を上下に広げて切り出す。"""
    y0 = LOG_Y0 - MAX_OFFSET_Y
    y1 = LOG_Y0 + LOG_ROWS * ROW_HEIGHT + MAX_OFFSET_Y
    return luma[y0:y1, :LOG_WIDTH]


def locate_log(regions: list[Image]) -> int:
    """ダメージの行を最も多く読める縦のずれ（px、4K基準）を返す。

    行の枠が1pxずれるだけでも読めなくなるため、実際の読み取り結果で決める。
    同数なら既定の位置に近い方を選び、1行も読めなければ0を返す。
    """
    templates = _templates()

    def count(offset: int) -> int:
        y0 = MAX_OFFSET_Y + offset
        return sum(
            _read(region[y : y + ROW_HEIGHT], *templates) is not None
            for region in regions
            for y in range(y0, y0 + LOG_ROWS * ROW_HEIGHT, ROW_HEIGHT)
        )

    offsets = sorted(range(-MAX_OFFSET_Y, MAX_OFFSET_Y + 1), key=abs)
    return max(offsets, key=count)


def read_hits(
    lines: tuple[LogLine, ...], reset_time: float
) -> tuple[list[Hit], list[float]]:
    """2回以上の一致を要求。異なる金額が読めた場合は保留する。"""
    if not lines:
        return [], []
    templates = _templates()
    hits = []
    uncertain = []
    for line in lines:
        if line.time >= reset_time:
            continue
        rows = [
            (v, row)
            for row in line.samples
            if (v := _read(row, *templates)) is not None
        ]
        values = [v for v, _ in rows]
        if len(values) >= 2 and len(set(values)) == 1:
            positions = {_find_target(row, templates[1]) for _, row in rows}
            target_x = positions.pop() if len(positions) == 1 else None
            hits.append(Hit(line.time, values[0], target_x))
        elif values:
            uncertain.append(line.time)
    return hits, uncertain
