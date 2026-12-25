"""木人の録画を解析し、計測時間とHP推移をJSONで出力する。

使い方: uv run python -m ff14_dps_analyzer.analyze <動画> [-o 出力.json]
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

import numpy as np

from . import battle_log, hp_reader, hybrid
from .capture import HudFrames, read_hud

SCHEMA_VERSION = 1


def _sec(x: float) -> float:
    return round(x, 3)


def analyze(frames: HudFrames, source_name: str) -> dict[str, Any]:
    fraction = hp_reader.bar_fraction(frames.bar)
    reset = hp_reader.detect_reset(fraction)
    templates = hp_reader.build_templates(frames.text, fraction)
    percent, confidence = hp_reader.read_percent(frames.text, templates)
    series = hp_reader.clean_series(frames.times, percent, confidence, fraction, reset)
    start = series.start_index
    hits, uncertain = battle_log.read_hits(frames.log_lines, float(frames.times[reset]))
    hits = [h for h in hits if h.time >= frames.times[start] - 1]
    extra = {}
    hit_counts = {}
    if hits:
        filtered = hybrid.reject_rebounds(
            frames.times, percent, confidence, fraction, series, hits
        )
        series = hp_reader.clean_series(
            frames.times, percent, filtered, fraction, reset
        )
        series, added, review = hybrid.fill_gaps(
            series, frames.times, percent, filtered, fraction, hits, uncertain
        )
        offset_x = battle_log.locate_offset_x(hits)
        hit_counts = {"hitCounts": battle_log.count_kinds(hits, offset_x)}
        extra = {
            "battleLog": {
                # 既定の位置からの縦・横のずれ（px、4K基準）
                "offsetYPx": frames.log_offset_y,
                "offsetXPx": offset_x,
                "hits": len(hits),
                "damage": sum(h.damage for h in hits),
                "uncertainLines": sum(
                    1 for t in uncertain if t >= frames.times[start] - 1
                ),
                "excludedFrames": int(np.count_nonzero(filtered != confidence)),
                "estimatedPoints": [[_sec(p.time), p.percent] for p in added],
                "reviewAtSec": review,
            }
        }
    series = hp_reader.fill_tail_from_bar(series, frames.times, fraction)

    t_start = float(frames.times[start])
    t_reset = float(frames.times[reset])
    last = series.points[-1]
    fight_frames = reset - start
    return {
        "schemaVersion": SCHEMA_VERSION,
        # ローカルのパスは出力しない（docs/security.md）
        "source": {
            "file": source_name,
            "durationSec": _sec(frames.duration),
            "frameRate": round(frames.frame_rate, 3),
        },
        # 時刻はすべて動画の先頭からの秒
        "events": {
            "startSec": _sec(t_start),
            "lastHpChangeSec": _sec(last.time),
            "resetSec": _sec(t_reset),
        },
        "durations": {
            "toResetSec": _sec(t_reset - t_start),
            "toLastHpChangeSec": _sec(last.time - t_start),
        },
        "finalHpPercent": last.percent,
        "hpPercent": [[_sec(p.time), p.percent] for p in series.points],
        # ログを読めたときだけ。各ヒットを1つの分類だけに数える
        **hit_counts,
        "quality": {
            "fightFrames": fight_frames,
            "rejectedFrames": series.rejected_frames,
            "rejectedRatio": round(series.rejected_frames / fight_frames, 4),
            "medianConfidence": round(float(np.median(confidence[start:reset])), 3),
            # HUDの既定の位置からのずれ [dx, dy]（px、1080基準）
            "hudOffsetPx": list(frames.offset),
            # 末尾をバーの値で補った点の数（0なら%の文字だけで描けている）
            "barFilledPoints": series.bar_filled_points,
            **extra,
        },
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("video", type=Path)
    parser.add_argument("-o", "--output", type=Path, help="出力先（省略時は標準出力）")
    parser.add_argument(
        "--hp-only", action="store_true", help="バトルログを使わずに解析"
    )
    args = parser.parse_args(argv)

    try:
        result = analyze(
            read_hud(args.video, use_log=not args.hp_only), args.video.name
        )
    except ValueError as e:
        print(f"解析できませんでした: {e}", file=sys.stderr)
        return 1
    text = json.dumps(result, ensure_ascii=False, indent=2)
    if args.output:
        args.output.write_text(text + "\n", encoding="utf-8")
    else:
        print(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
