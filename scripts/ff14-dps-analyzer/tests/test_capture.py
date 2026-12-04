import numpy as np
import pytest

from ff14_dps_analyzer import capture
from ff14_dps_analyzer import hp_reader as hr


class TestHudScale:
    @pytest.mark.parametrize(
        ("width", "height", "scale"),
        [(1920, 1080, 1), (1920, 1088, 1), (3840, 2160, 2), (3840, 2176, 2)],
    )
    def test_supported_sizes(self, width: int, height: int, scale: int) -> None:
        assert capture.hud_scale(width, height) == scale

    @pytest.mark.parametrize(("width", "height"), [(1280, 720), (2560, 1440), (3840, 1080)])
    def test_unsupported_sizes_raise(self, width: int, height: int) -> None:
        with pytest.raises(ValueError, match="対応"):
            capture.hud_scale(width, height)


class TestCropHud:
    def test_4k_matches_1080_after_downscale(self) -> None:
        # 1080の画像を各画素2x2に拡大した4K画像は、切り出し結果が1080と一致する
        rng = np.random.default_rng(0)
        image = rng.integers(0, 256, size=(1080, 1920, 3), dtype=np.uint8)
        image_4k = image.repeat(2, axis=0).repeat(2, axis=1)
        text, bar = capture.crop_hud(image, 1)
        text_4k, bar_4k = capture.crop_hud(image_4k, 2)
        np.testing.assert_array_equal(text_4k, text)
        np.testing.assert_array_equal(bar_4k, bar)
        assert text.shape == (hr.TEXT_Y1 - hr.TEXT_Y0, hr.TEXT_X1 - hr.TEXT_X0)
        assert bar.shape == (hr.BAR_Y1 - hr.BAR_Y0, hr.BAR_X1 - hr.BAR_X0, 3)

    def test_4k_averages_each_block(self) -> None:
        image = np.zeros((2160, 3840, 3), dtype=np.uint8)
        y, x = hr.BAR_Y0 * 2, hr.BAR_X0 * 2
        image[y, x] = 200  # 2x2ブロックのうち1画素だけ明るい
        _, bar = capture.crop_hud(image, 2)
        assert bar[0, 0, 0] == 50
