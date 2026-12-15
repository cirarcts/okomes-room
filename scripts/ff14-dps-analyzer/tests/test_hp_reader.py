import numpy as np
import pytest

from ff14_dps_analyzer import hp_reader as hr
from ff14_dps_analyzer.analyze import analyze
from ff14_dps_analyzer.capture import HudFrames

WIDTH = hr.BAR_X1 - hr.BAR_X0
FILLED = (240, 168, 168)
EMPTY = (75, 26, 26)
BACKGROUND = (40, 40, 40)


def make_bar(fractions: list[float | None]) -> np.ndarray:
    """残量の割合からバーの画像を作る。None はバーが表示されていないフレーム。"""
    bar = np.empty((len(fractions), 2, WIDTH, 3), dtype=np.uint8)
    for i, f in enumerate(fractions):
        if f is None:
            bar[i] = BACKGROUND
            continue
        filled = round(f * WIDTH)
        bar[i, :, :filled] = FILLED
        bar[i, :, filled:] = EMPTY
    return bar


def random_templates(seed: int = 0) -> np.ndarray:
    rng = np.random.default_rng(seed)
    return rng.uniform(0, 255, size=(10, hr.TEXT_Y1 - hr.TEXT_Y0, hr.GLYPH_WIDTH))


def make_text(digits: list[tuple[int, int]], templates: np.ndarray) -> np.ndarray:
    """(左端のオフセット, 数字) の並びからHP%の文字画像を作る。"""
    text = np.zeros((hr.TEXT_Y1 - hr.TEXT_Y0, hr.TEXT_X1 - hr.TEXT_X0))
    for offset, digit in digits:
        text[:, offset : offset + hr.GLYPH_WIDTH] = templates[digit]
    return text


def test_analysis_includes_first_hit_before_bar_moves() -> None:
    templates = random_templates()
    # 各十の位の見本を作れるように、99.9%の後は95%、85%、…、5%と減らす。
    values = [999, *range(950, 0, -100)]
    glyphs = [
        make_text([(0, v // 100), (7, v // 10 % 10), (18, v % 10)], templates)
        for v in values
    ]
    full = np.zeros_like(glyphs[0])
    text = np.stack([full, full, *np.repeat(glyphs, 2, axis=0), full])
    frames = HudFrames(
        times=np.arange(len(text)) / 60,
        text=text,
        bar=make_bar([1.0] * 4 + [v / 1000 for v in values[1:] for _ in range(2)] + [1.0]),
        frame_rate=60,
        duration=len(text) / 60,
    )
    result = analyze(frames, "test.webm")
    assert result["events"]["startSec"] == 0.033
    assert result["hpPercent"][0] == [0.033, 99.9]
    assert result["events"]["resetSec"] == 0.4
    assert result["durations"]["toResetSec"] == 0.367
    assert result["quality"]["fightFrames"] == 22


class TestBarFraction:
    def test_reads_fill_ratio(self) -> None:
        result = hr.bar_fraction(make_bar([1.0, 0.5, 0.0]))
        np.testing.assert_allclose(result, [1.0, 0.5, 0.0], atol=1 / WIDTH)

    def test_hidden_bar_is_nan(self) -> None:
        assert np.isnan(hr.bar_fraction(make_bar([None]))[0])


class TestDetectReset:
    def test_reset(self) -> None:
        fraction = np.array([np.nan, 1.0, 1.0, 0.98, 0.5, 0.01, 1.0, 0.99])
        assert hr.detect_reset(fraction) == 6

    def test_boundary_at_full_threshold(self) -> None:
        # リセット時はしきい値ちょうどで満タン
        fraction = np.array([hr.FULL_FRACTION, hr.FULL_FRACTION - 1e-3, 0.1, hr.FULL_FRACTION])
        assert hr.detect_reset(fraction) == 3

    def test_flicker_near_full_is_not_reset(self) -> None:
        # 序盤に満タン付近で値が揺れても、HPが半分を下回るまではリセットとみなさない
        fraction = np.array([1.0, 0.994, 0.997, 0.99, 0.6, 0.2, 0.01, 1.0])
        assert hr.detect_reset(fraction) == 7

    def test_reset_armed_boundary(self) -> None:
        # ちょうど半分ではまだ。半分を下回った後の満タンからリセット
        armed = hr.RESET_ARMED_FRACTION
        fraction = np.array([1.0, armed, 1.0, armed - 1e-3, 1.0])
        assert hr.detect_reset(fraction) == 4

    def test_hidden_bar_mid_fight_is_not_reset(self) -> None:
        # 戦闘中にバーが一瞬見えなくなっても、リセットとはみなさない
        fraction = np.array([1.0, 0.9, np.nan, np.nan, 0.4, 1.0])
        assert hr.detect_reset(fraction) == 5

    def test_no_damage_raises(self) -> None:
        with pytest.raises(ValueError, match="リセット"):
            hr.detect_reset(np.array([1.0, np.nan, 1.0]))

    def test_no_reset_raises(self) -> None:
        with pytest.raises(ValueError, match="リセット"):
            hr.detect_reset(np.array([1.0, 0.5, 0.2]))

    def test_return_to_full_without_low_hp_raises(self) -> None:
        # 半分を下回らずに満タンへ戻った（測定になっていない）
        with pytest.raises(ValueError, match="半分を下回っていません"):
            hr.detect_reset(np.array([1.0, 0.9, 0.7, 1.0]))


class TestReadPercent:
    def test_reads_wide_and_narrow_formats(self) -> None:
        t = random_templates()
        o = hr.WIDE_DIGIT_OFFSETS
        texts = np.stack(
            [
                make_text([(o[0], 6), (o[1], 0), (o[2], 2)], t),  # 60.2%
                make_text([(o[0], 0), (o[1], 1), (o[2], 8)], t),  # 01.8%
                make_text([(0, 0), (hr.NARROW_DECIMAL_OFFSETS[1], 3)], t),  # 0.3%
            ]
        )
        value, confidence = hr.read_percent(texts, t)
        np.testing.assert_allclose(value, [60.2, 1.8, 0.3])
        assert (confidence > 0.99).all()

    def test_narrow_format_requires_leading_zero(self) -> None:
        # 2桁形式の後半が隠れて「6」と小数だけが見えても、6.x とは読まない
        t = random_templates()
        text = make_text([(0, 6), (hr.NARROW_DECIMAL_OFFSETS[1], 2)], t)[None]
        value, _ = hr.read_percent(text, t)
        assert value[0] >= 60

    def test_build_templates_requires_every_digit(self) -> None:
        text = np.zeros((3, hr.TEXT_Y1 - hr.TEXT_Y0, hr.TEXT_X1 - hr.TEXT_X0))
        with pytest.raises(ValueError, match="見本"):
            hr.build_templates(text, np.array([0.55, 0.45, 0.35]))


class TestCleanSeries:
    def series(self, percent: list[float], confidence: list[float] | None = None) -> hr.HpSeries:
        n = len(percent)
        return hr.clean_series(
            times=np.arange(n, dtype=float),
            percent=np.array(percent),
            confidence=np.array(confidence or [0.9] * n),
            fraction=np.full(n, 1.0),
            reset=n,
        )

    @pytest.mark.parametrize("first", [99.9, 99.7, 98.3])
    def test_starts_at_first_confirmed_percent_while_bar_is_full(self, first: float) -> None:
        # 満タン、単発の誤読、低信頼度の読み取りは計測区間に含めない。
        s = self.series(
            [100, 100, 99.8, 99.6, 99.6, first, first, 97, 97],
            [0.9, 0.9, 0.9, 0.2, 0.2, 0.9, 0.9, 0.9, 0.9],
        )
        assert s.start_index == 5
        assert s.points[0] == hr.HpPoint(time=5, percent=first)
        assert s.rejected_frames == 2

    def test_records_only_changes(self) -> None:
        s = self.series([98.0, 98.0, 98.0, 97.5, 97.5, 97.5])
        assert [(p.time, p.percent) for p in s.points] == [(0, 98.0), (3, 97.5)]

    def test_rejects_single_frame_and_increase(self) -> None:
        # 1フレームだけの誤読（12.0）と、増加（99.0）を除く
        s = self.series([98.0, 98.0, 12.0, 99.0, 99.0, 97.0, 97.0])
        assert [p.percent for p in s.points] == [98.0, 97.0]
        # 誤読の直前（次と値が違う）、12.0、99.0 x2、最後のフレーム（次と比べられない）
        assert s.rejected_frames == 5

    def test_rejects_low_confidence(self) -> None:
        s = self.series([98.0, 98.0, 50.0, 50.0, 50.0], [0.9, 0.9, 0.1, 0.1, 0.1])
        assert [p.percent for p in s.points] == [98.0]

    def test_rejects_value_above_bar(self) -> None:
        n = 4
        s = hr.clean_series(
            times=np.arange(n, dtype=float),
            percent=np.array([90.0, 90.0, 50.0, 50.0]),
            confidence=np.full(n, 0.9),
            fraction=np.array([0.95, 0.95, 0.4, 0.4]),  # 50%はバー（40%）を超える
            reset=n,
        )
        assert [p.percent for p in s.points] == [90.0]

    def test_rejects_value_far_below_bar(self) -> None:
        n = 4
        s = hr.clean_series(
            times=np.arange(n, dtype=float),
            percent=np.array([60.2, 60.2, 6.2, 6.2]),
            confidence=np.full(n, 0.9),
            fraction=np.array([0.61, 0.61, 0.61, 0.61]),  # 6.2%はバー（61%）から離れすぎ
            reset=n,
        )
        assert [p.percent for p in s.points] == [60.2]

    def test_rejects_reading_while_bar_hidden(self) -> None:
        # バーが見えない間の誤読（0.2）を採用すると、以降の正しい値がすべて「増加」で捨てられる
        n = 7
        s = hr.clean_series(
            times=np.arange(n, dtype=float),
            percent=np.array([60.2, 60.2, 0.2, 0.2, 59.0, 59.0, 59.0]),
            confidence=np.full(n, 0.9),
            fraction=np.array([0.61, 0.61, np.nan, np.nan, 0.6, 0.6, 0.6]),
            reset=n,
        )
        assert [p.percent for p in s.points] == [60.2, 59.0]

    def test_no_reading_raises(self) -> None:
        with pytest.raises(ValueError, match="読み取れた"):
            self.series([50.0, 50.0], [0.1, 0.1])


class TestFillTailFromBar:
    N = hr.BAR_FILL_STABLE_FRAMES

    def fill(self, last: float, bar: list[float]) -> hr.HpSeries:
        """最後に読めた値 last（時刻0）の後に、バーの値（%）が1フレームずつ続く。"""
        n = len(bar) + 1
        series = hr.HpSeries(
            start_index=0,
            reset_index=n,
            points=[hr.HpPoint(time=0.0, percent=last)],
            rejected_frames=0,
        )
        fraction = np.array([last, *bar]) / 100
        return hr.fill_tail_from_bar(series, np.arange(n, dtype=float), fraction)

    def test_fills_decrease_after_last_reading(self) -> None:
        s = self.fill(2.4, [2.6] * self.N + [2.0] * self.N + [0.3] * self.N)
        assert [(p.time, p.percent) for p in s.points] == [
            (0, 2.4),
            (1 + self.N, 2.0),
            (1 + 2 * self.N, 0.3),
        ]
        assert s.bar_filled_points == 2

    def test_margin_boundary(self) -> None:
        # バーの遅れの範囲（2.4 - 0.35 以上）は補わない
        assert self.fill(2.4, [2.1] * self.N).bar_filled_points == 0
        assert self.fill(2.4, [2.0] * self.N).bar_filled_points == 1

    def test_requires_stable_frames(self) -> None:
        # 減少アニメーションの途中の値（N-1フレーム）は使わない
        s = self.fill(2.4, [1.0] * (self.N - 1) + [0.3] * self.N)
        assert [p.percent for p in s.points] == [2.4, 0.3]

    def test_ignores_flicker_up_and_hidden_bar(self) -> None:
        s = self.fill(
            2.4,
            [1.4] * self.N + [1.7] * self.N + [np.nan] * self.N + [1.4] * self.N,
        )
        assert [p.percent for p in s.points] == [2.4, 1.4]

    def test_no_change_keeps_series(self) -> None:
        s = self.fill(0.1, [0.3] * self.N)
        assert [p.percent for p in s.points] == [0.1]
        assert s.bar_filled_points == 0


class TestLongestRun:
    def test_picks_longest(self) -> None:
        mask = np.array([1, 1, 0, 1, 1, 1, 0, 1], dtype=bool)
        assert hr._longest_run(mask) == (3, 3)

    def test_run_reaching_the_end(self) -> None:
        mask = np.array([0, 1, 1, 1], dtype=bool)
        assert hr._longest_run(mask) == (1, 3)

    def test_no_run(self) -> None:
        assert hr._longest_run(np.zeros(4, dtype=bool)) == (0, 0)


def make_region(dx: int, dy: int, frames: int = 4, margin: int = hr.LOCATE_MARGIN) -> np.ndarray:
    """既定の位置から (dx, dy) ずれたバーを含む、探索範囲の画像を作る。"""
    height = hr.BAR_Y1 - hr.BAR_Y0 + margin * 2
    region = np.full((frames, height, WIDTH + margin * 2, 3), BACKGROUND, dtype=np.uint8)
    bar = make_bar([1.0, 0.6, 0.3, 0.0][:frames])
    top, left = margin + dy, margin + dx
    region[:, top : top + 2, left : left + WIDTH] = bar
    return region


class TestLocateBar:
    def test_default_position(self) -> None:
        assert hr.locate_bar(make_region(0, 0)) == (0, 0)

    def test_shifted_position(self) -> None:
        assert hr.locate_bar(make_region(21, 3)) == (21, 3)

    def test_edge_of_margin(self) -> None:
        m = hr.LOCATE_MARGIN
        assert hr.locate_bar(make_region(-m, -m)) == (-m, -m)

    def test_short_bar_is_ignored(self) -> None:
        # 既定の長さに足りない帯（ゲージや背景）はバーとみなさない
        region = make_region(0, 0)
        region[:, :, hr.LOCATE_MARGIN + int(WIDTH * 0.9) :] = BACKGROUND
        with pytest.raises(ValueError, match="HPバーが見つかりません"):
            hr.locate_bar(region)

    def test_not_found(self) -> None:
        region = np.full_like(make_region(0, 0), BACKGROUND)
        with pytest.raises(ValueError, match="HPバーが見つかりません"):
            hr.locate_bar(region)
