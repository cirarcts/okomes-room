"""動画をデコードし、HUDの必要な範囲だけをフレームごとに切り出す。"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import av
import numpy as np
from numpy.typing import NDArray

from . import hp_reader as hud

# 対応する解像度の幅と、HUDの座標（1920x1080基準）に対する倍率。
# 4Kでも HUD の配置は同じで、座標が2倍になるだけなので、切り出してから縮小する。
SCALE_BY_WIDTH = {1920: 1, 3840: 2}


@dataclass(frozen=True)
class HudFrames:
    times: NDArray[np.float64]
    """各フレームの表示時刻（秒）。フレーム番号ではなく PTS から求める。"""
    text: NDArray[np.float64]
    """HP%の文字の赤チャンネル (フレーム数, 高さ, 幅)。1080相当の大きさ。"""
    bar: NDArray[np.uint8]
    """HPバー (フレーム数, 行, 幅, RGB)。1080相当の大きさ。"""
    frame_rate: float
    duration: float


def hud_scale(width: int, height: int) -> int:
    """録画の解像度から、1080基準の座標に対する倍率を返す。"""
    scale = SCALE_BY_WIDTH.get(width)
    # VP9 の録画は高さが16の倍数で記録される（1080 → 1088）が、表示は 1080 の倍数
    if scale is None or height not in (1080 * scale, 1088 * scale):
        raise ValueError(f"1920x1080 または 3840x2160 の録画のみ対応しています（{width}x{height}）")
    return scale


def _block_mean(image: NDArray[np.uint8], scale: int) -> NDArray[np.float64]:
    """scale x scale のブロックごとに平均し、1/scale に縮小する。"""
    if scale == 1:
        return image.astype(np.float64)
    h, w = image.shape[0] // scale, image.shape[1] // scale
    blocks = image.reshape(h, scale, w, scale, *image.shape[2:])
    return blocks.astype(np.float64).mean(axis=(1, 3))


def crop_hud(
    image: NDArray[np.uint8], scale: int
) -> tuple[NDArray[np.float64], NDArray[np.uint8]]:
    """1フレームから (HP%の文字の赤チャンネル, HPバー) を1080相当の大きさで切り出す。"""
    s = scale
    text = image[hud.TEXT_Y0 * s : hud.TEXT_Y1 * s, hud.TEXT_X0 * s : hud.TEXT_X1 * s, 0]
    bar = image[hud.BAR_Y0 * s : hud.BAR_Y1 * s, hud.BAR_X0 * s : hud.BAR_X1 * s]
    return _block_mean(text, s), np.round(_block_mean(bar, s)).astype(np.uint8)


def read_hud(path: Path) -> HudFrames:
    with av.open(str(path)) as container:
        stream = container.streams.video[0]
        stream.thread_type = "AUTO"
        scale = hud_scale(stream.codec_context.width, stream.codec_context.height)
        times: list[float] = []
        texts: list[NDArray[np.float64]] = []
        bars: list[NDArray[np.uint8]] = []
        for frame in container.decode(stream):
            if frame.time is None:
                continue
            text, bar = crop_hud(frame.to_ndarray(format="rgb24"), scale)
            times.append(frame.time)
            texts.append(text)
            bars.append(bar)
        rate = float(stream.average_rate) if stream.average_rate else 0.0
        duration = container.duration / av.time_base if container.duration else times[-1]
    return HudFrames(
        times=np.asarray(times),
        text=np.asarray(texts),
        bar=np.asarray(bars),
        frame_rate=rate,
        duration=float(duration),
    )
