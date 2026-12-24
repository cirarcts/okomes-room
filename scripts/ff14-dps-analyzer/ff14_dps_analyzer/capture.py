"""動画をデコードし、HUDの必要な範囲だけをフレームごとに切り出す。"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import av
import numpy as np
from numpy.typing import NDArray

from . import hp_reader as hud
from .battle_log import (
    LogLine,
    ScrollTracker,
    crop_log,
    crop_search_region,
    locate_log,
)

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
    offset: tuple[int, int] = (0, 0)
    """HUDの既定の位置からのずれ (dx, dy)（px、1080基準）"""

    log_lines: tuple[LogLine, ...] = ()
    log_offset_y: int = 0
    """バトルログの既定の位置からの縦のずれ（px、4K基準）"""


# 位置の推定に使うフレームの数（録画全体から等間隔に取る）
LOCATE_SAMPLES = 40
# ログの行は1フレームに何行も並ぶため、位置の推定は一部のフレームで足りる
LOG_LOCATE_STEP = 4


def hud_scale(width: int, height: int) -> int:
    """録画の解像度から、1080基準の座標に対する倍率を返す。"""
    scale = SCALE_BY_WIDTH.get(width)
    # VP9 の録画は高さが16の倍数で記録される（1080 → 1088）が、表示は 1080 の倍数
    if scale is None or height not in (1080 * scale, 1088 * scale):
        raise ValueError(
            f"1920x1080 または 3840x2160 の録画のみ対応しています（{width}x{height}）"
        )
    return scale


def _block_mean(image: NDArray[np.uint8], scale: int) -> NDArray[np.float64]:
    """scale x scale のブロックごとに平均し、1/scale に縮小する。"""
    if scale == 1:
        return image.astype(np.float64)
    h, w = image.shape[0] // scale, image.shape[1] // scale
    blocks = image.reshape(h, scale, w, scale, *image.shape[2:])
    return blocks.astype(np.float64).mean(axis=(1, 3))


def _crop(
    image: NDArray[np.uint8], scale: int, y0: int, y1: int, x0: int, x1: int
) -> NDArray[np.float64]:
    """1080基準の範囲を切り出し、1080相当の大きさにする。"""
    return _block_mean(image[y0 * scale : y1 * scale, x0 * scale : x1 * scale], scale)


def crop_hud(
    image: NDArray[np.uint8], scale: int, offset: tuple[int, int] = (0, 0)
) -> tuple[NDArray[np.float64], NDArray[np.uint8]]:
    """1フレームから (HP%の文字の赤チャンネル, HPバー) を1080相当の大きさで切り出す。

    offset: HUDの既定の位置からのずれ (dx, dy)。文字とバーは同じだけずれているとみなす。
    """
    dx, dy = offset
    text = _crop(
        image,
        scale,
        hud.TEXT_Y0 + dy,
        hud.TEXT_Y1 + dy,
        hud.TEXT_X0 + dx,
        hud.TEXT_X1 + dx,
    )[..., 0]
    bar = _crop(
        image, scale, hud.BAR_Y0 + dy, hud.BAR_Y1 + dy, hud.BAR_X0 + dx, hud.BAR_X1 + dx
    )
    return text, np.round(bar).astype(np.uint8)


def crop_bar_region(image: NDArray[np.uint8], scale: int) -> NDArray[np.uint8]:
    """位置の推定用に、既定のバーの範囲を上下左右に広げて切り出す。"""
    m = hud.LOCATE_MARGIN
    region = _crop(
        image, scale, hud.BAR_Y0 - m, hud.BAR_Y1 + m, hud.BAR_X0 - m, hud.BAR_X1 + m
    )
    return np.round(region).astype(np.uint8)


def _log_luma(frame: av.VideoFrame, scale: int) -> NDArray[np.uint8] | None:
    """ログを読める形式（4K・YUV420P）なら輝度を返す。"""
    if scale != 2 or frame.format.name != "yuv420p":
        return None
    plane = frame.planes[0]
    return np.frombuffer(plane, np.uint8).reshape(-1, plane.line_size)


def _locate(
    container: av.container.InputContainer,
    stream: av.video.stream.VideoStream,
    scale: int,
    use_log: bool,
) -> tuple[tuple[int, int], int]:
    """録画全体から等間隔にフレームを取り、HUDとバトルログのずれを推定する。"""
    duration = container.duration / av.time_base if container.duration else 0.0
    if duration <= 0 or stream.time_base is None:
        return (0, 0), 0
    regions: list[NDArray[np.uint8]] = []
    log_regions: list[NDArray[np.uint8]] = []
    for k in range(LOCATE_SAMPLES):
        target = duration * (k + 0.5) / LOCATE_SAMPLES
        container.seek(int(target / stream.time_base), stream=stream)
        for frame in container.decode(stream):
            if frame.time is not None and frame.time >= target:
                regions.append(crop_bar_region(frame.to_ndarray(format="rgb24"), scale))
                if use_log and k % LOG_LOCATE_STEP == 0:
                    luma = _log_luma(frame, scale)
                    if luma is not None:
                        log_regions.append(crop_search_region(luma).copy())
                break
    return hud.locate_bar(np.stack(regions)), locate_log(log_regions)


def read_hud(path: Path, *, use_log: bool = True) -> HudFrames:
    with av.open(str(path)) as container:
        stream = container.streams.video[0]
        stream.thread_type = "AUTO"
        scale = hud_scale(stream.codec_context.width, stream.codec_context.height)
        offset, log_offset_y = _locate(container, stream, scale, use_log)
        container.seek(0, stream=stream)
        times: list[float] = []
        texts: list[NDArray[np.float64]] = []
        bars: list[NDArray[np.uint8]] = []
        tracker = ScrollTracker()
        for frame in container.decode(stream):
            if frame.time is None:
                continue
            if use_log and len(times) % 4 == 0:
                luma = _log_luma(frame, scale)
                if luma is not None:
                    tracker.observe(frame.time, crop_log(luma, log_offset_y))
            text, bar = crop_hud(frame.to_ndarray(format="rgb24"), scale, offset)
            times.append(frame.time)
            texts.append(text)
            bars.append(bar)
        rate = float(stream.average_rate) if stream.average_rate else 0.0
        duration = (
            container.duration / av.time_base if container.duration else times[-1]
        )
    return HudFrames(
        times=np.asarray(times),
        text=np.asarray(texts),
        bar=np.asarray(bars),
        frame_rate=rate,
        duration=float(duration),
        offset=offset,
        log_lines=tuple(tracker.lines),
        log_offset_y=log_offset_y,
    )
