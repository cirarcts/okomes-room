"""バトルログの抽出、検算、補完の境界。録画本体はテストに含めない。"""

import numpy as np
import pytest
from ff14_dps_analyzer import battle_log as log
from ff14_dps_analyzer import hybrid
from ff14_dps_analyzer.hp_reader import HpPoint, HpSeries


def test_scroll_tracks_only_new_rows_and_keeps_first_time():
    rng = np.random.default_rng(52)
    rows = rng.integers(0, 255, (18, 26, 800), dtype=np.uint8)
    tracker = log.ScrollTracker()
    for time, shift in [(0, 0), (0.1, 0), (0.2, 2), (0.3, 3), (0.7, 3)]:
        tracker.observe(time, rows[shift : shift + 15].reshape(390, 800))
    assert [line.time for line in tracker.lines] == [0.2, 0.2, 0.3]
    for i, line in enumerate(tracker.lines):
        assert len(line.samples) == 2
        for sample in line.samples:
            np.testing.assert_array_equal(sample, rows[15 + i])


def render(value, kind=0, bonus=False):
    digits, targets, suffix = log._templates()
    row = np.zeros((26, 800), dtype=np.uint8)

    def put(x, features):
        pixels = features.reshape(18, -1)
        row[3:21, x : x + pixels.shape[1]] = np.rint(
            240 * (pixels - pixels.min()) / np.ptp(pixels)
        )

    put(148, targets[kind])
    for n, digit in enumerate(value):
        put(224 + round(13.4 * n), digits[int(digit)])
    put(224 + round(13.4 * len(value)) + (70 if bonus else 0), suffix)
    return row


@pytest.mark.parametrize(
    "digits,kind,bonus", [("4785", 0, False), ("50080", 1, False), ("120596", 0, True)]
)
def test_reader_requires_target_and_suffix(digits, kind, bonus):
    row = render(digits, kind, bonus)
    assert log._read(row, *log._templates()) == int(digits)
    row[:, 148:221] = 0
    assert log._read(row, *log._templates()) is None


def test_votes_reset_and_repeated_damage():
    a, b = render("34567"), render("45678")
    lines = tuple(
        log.LogLine(i, rows)
        for i, rows in enumerate([[a], [a, b, a], [a, a], [a, a], [b, b]])
    )
    assert log.read_hits(lines, 4) == ([log.Hit(2, 34567), log.Hit(3, 34567)], [0, 1])
    # render は「木人に」を148pxに置く
    assert [h.target_x for h in log.read_hits(lines, 4)[0]] == [148, 148]
    assert log.read_hits((), 4) == ([], [])


def gap(last=73038, plateau=38.26, uncertain=(), visible=False):
    t = np.arange(180) / 60
    v = np.full(180, 38.7)
    v[-1] = 37.4
    c = np.ones(180)
    if not visible:
        c[10:-1] = 0
    bar = v.copy()
    bar[60:105] = plateau
    series = HpSeries(0, 180, [HpPoint(0, 38.7), HpPoint(t[-1], 37.4)], 170)
    hits = [log.Hit(0.7, 50080), log.Hit(1.8, last)]
    return hybrid.fill_gaps(series, t, v, c, bar / 100, hits, list(uncertain))


def test_estimate_inside_confirmed_gap_only():
    series, added, review = gap()
    assert added == [HpPoint(0.7, 38.2)]
    assert series.points[1] == added[0]
    assert series.points[0].time == 0 and series.points[-1].percent == 37.4
    assert not review


@pytest.mark.parametrize(
    "options",
    [
        {"last": 30000},
        {"plateau": 38.7},
        {"plateau": np.nan},
        {"uncertain": [1.3]},
        {"visible": True},
    ],
)
def test_no_estimate_without_corroboration(options):
    series, added, _ = gap(**options)
    assert not added and len(series.points) == 2


def test_false_drop_requires_return_and_bar():
    t = np.arange(60) / 60
    v = np.full(60, 47.3)
    v[10:12] = 42.3
    c = np.ones(60)
    bar = np.full(60, 0.473)
    series = HpSeries(0, 60, [HpPoint(0, 47.3)], 0)
    assert hybrid.reject_rebounds(t, v, c, bar, series, [])[10] == 0
    bar[12:] = np.nan
    assert hybrid.reject_rebounds(t, v, c, bar, series, [])[10] == 1


def test_resync_does_not_mix_old_samples_with_new_screen():
    rng = np.random.default_rng(9)
    rows = rng.integers(0, 255, (31, 26, 800), dtype=np.uint8)
    tracker = log.ScrollTracker()
    for time, shift in [(0, 0), (0.1, 1), (1.2, 16), (1.3, 16), (1.4, 16)]:
        tracker.observe(time, rows[shift : shift + 15])
    assert len(tracker.lines) == 1
    assert len(tracker.lines[0].samples) == 1


def test_reader_ignores_one_digit_bonus():
    row = render("43573", bonus=True)
    row[:, 320:] = np.roll(row[:, 320:], -14, axis=1)
    assert log._read(row, *log._templates()) == 43573


def test_no_fill_for_simultaneous_hits():
    t = np.arange(180) / 60
    values = np.full(180, 38.7)
    series = HpSeries(0, 180, [HpPoint(0, 38.7), HpPoint(2.5, 37.4)], 0)
    hits = [log.Hit(1, 50080), log.Hit(1, 73038)]
    c = np.zeros_like(t)
    c[0] = 1
    result, added, review = hybrid.fill_gaps(
        series, t, values, c, values / 100, hits, []
    )
    assert not added and review == [2.5] and result == series


@pytest.mark.parametrize("shift,bonus", [(440, False), (390, True)])
def test_clipped_damage_suffix_does_not_skip_next_hit(shift, bonus):
    row = render("120596", bonus=bonus)
    clipped = np.zeros_like(row)
    clipped[:, shift:] = row[:, :-shift]
    lines = (log.LogLine(1, [clipped, clipped]), log.LogLine(2, [row, row]))
    assert log.read_hits(lines, 3) == ([log.Hit(2, 120596)], [])


def screen(offset, rows=log.LOG_ROWS):
    """ログを既定の位置から offset だけずらして描いた4Kフレームの輝度。"""
    luma = np.zeros((2160, 3840), dtype=np.uint8)
    for n in range(rows):
        y = log.LOG_Y0 + offset + n * log.ROW_HEIGHT
        luma[y : y + log.ROW_HEIGHT, : log.LOG_WIDTH] = render(str(34567 + n))
    return luma


@pytest.mark.parametrize("offset", [-log.MAX_OFFSET_Y, -1, 0, 9, log.MAX_OFFSET_Y])
def test_locate_log_finds_vertical_offset(offset):
    luma = screen(offset)
    assert log.locate_log([log.crop_search_region(luma)]) == offset
    first = log.crop_log(luma, offset)[: log.ROW_HEIGHT]
    assert log._read(first, *log._templates()) == 34567


def test_locate_log_defaults_to_zero_without_readable_rows():
    assert log.locate_log([]) == 0
    assert log.locate_log([log.crop_search_region(screen(0, rows=0))]) == 0


def test_locate_log_uses_frames_with_damage():
    regions = [log.crop_search_region(screen(9, rows=n)) for n in (0, 0, 2)]
    assert log.locate_log(regions) == 9


@pytest.mark.parametrize(
    ("x", "kind"),
    [
        (146, "normal"),
        (240, "normal"),
        (274, "critical"),
        (368, "critical"),
        (310, "directHit"),
        (404, "directHit"),
        (433, "criticalDirectHit"),
        (526, "criticalDirectHit"),
        # 許容幅の境界
        (150, "normal"),
        (151, None),
        (228, "normal"),
        (227, None),
        (None, None),
    ],
)
def test_classify_by_target_position(x, kind):
    assert log.classify(x) == kind


def test_classification_ranges_do_not_overlap():
    for x in range(120, 688):
        matched = [
            kind
            for kind, (skill, auto) in log.KIND_X.items()
            if abs(x - skill) <= log.SKILL_TOLERANCE_X
            or abs(x - auto) <= log.AUTO_TOLERANCE_X
        ]
        assert len(matched) <= 1


@pytest.mark.parametrize("offset", [-16, -11, 0, 16])
def test_horizontal_offset_is_estimated_from_skill_rows(offset):
    # スキル4種とオートアタック（名前の幅で3pxずれた行）
    xs = [146, 146, 274, 310, 433, 243, 371]
    hits = [log.Hit(i, 10000, x + offset) for i, x in enumerate(xs)]
    assert log.locate_offset_x(hits) == offset
    assert [log.classify(h.target_x, offset) for h in hits] == [
        "normal",
        "normal",
        "critical",
        "directHit",
        "criticalDirectHit",
        "normal",
        "critical",
    ]


def test_horizontal_offset_defaults_to_zero():
    assert log.locate_offset_x([]) == 0
    assert log.locate_offset_x([log.Hit(1, 10000), log.Hit(2, 10000, 200)]) == 0


def test_count_kinds_is_exclusive():
    hits = [
        log.Hit(1, 10000, 274),
        log.Hit(2, 10000, 433),
        log.Hit(3, 10000),
    ]
    assert log.count_kinds(hits, 0) == {
        "normal": 0,
        "critical": 1,
        "directHit": 0,
        "criticalDirectHit": 1,
        "unclassified": 1,
    }
