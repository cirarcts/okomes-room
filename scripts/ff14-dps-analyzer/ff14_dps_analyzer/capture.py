"""動画をデコードし、HUDの必要な範囲だけをフレームごとに切り出す。"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import av
import numpy as np
from numpy.typing import NDArray

from . import hp_reader as hud

EXPECTED_SIZE = (1920, 1080)


@dataclass(frozen=True)
class HudFrames:
    times: NDArray[np.float64]
    """各フレームの表示時刻（秒）。フレーム番号ではなく PTS から求める。"""
    text: NDArray[np.float64]
    """HP%の文字の赤チャンネル (フレーム数, 高さ, 幅)"""
    bar: NDArray[np.uint8]
    """HPバー (フレーム数, 行, 幅, RGB)"""
    frame_rate: float
    duration: float


def read_hud(path: Path) -> HudFrames:
    with av.open(str(path)) as container:
        stream = container.streams.video[0]
        stream.thread_type = "AUTO"
        size = (stream.codec_context.width, stream.codec_context.height)
        # VP9 の録画は高さが1088で記録されるが、表示は1080
        if size[0] != EXPECTED_SIZE[0] or size[1] not in (1080, 1088):
            raise ValueError(f"1920x1080 の録画のみ対応しています（{size[0]}x{size[1]}）")
        times: list[float] = []
        texts: list[NDArray[np.uint8]] = []
        bars: list[NDArray[np.uint8]] = []
        for frame in container.decode(stream):
            if frame.time is None:
                continue
            image = frame.to_ndarray(format="rgb24")
            times.append(frame.time)
            texts.append(image[hud.TEXT_Y0 : hud.TEXT_Y1, hud.TEXT_X0 : hud.TEXT_X1, 0].copy())
            bars.append(image[hud.BAR_Y0 : hud.BAR_Y1, hud.BAR_X0 : hud.BAR_X1].copy())
        rate = float(stream.average_rate) if stream.average_rate else 0.0
        duration = container.duration / av.time_base if container.duration else times[-1]
    return HudFrames(
        times=np.asarray(times),
        text=np.asarray(texts, dtype=np.float64),
        bar=np.asarray(bars),
        frame_rate=rate,
        duration=float(duration),
    )
