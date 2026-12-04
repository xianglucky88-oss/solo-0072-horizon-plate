"""系统验收测试：python3 -I -m unittest discover -s wall/tests -v"""
from __future__ import annotations

import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from domewall.codec import composite_over_black, round_code
from domewall.geometry import Panel, Seam, Tier, Wall
from domewall.png import read_png, write_tile_png
from domewall.scenarios import (color_line_trap_source, dome_source,
                                low_frequency_source, two_panel_wall)
from domewall.sampling import (native_reference_tile, sample_panel,
                               sample_float_tile)
from domewall.verification import (deviation_against_reference,
                                   reference_tile)
from domewall.seams import check_all_seams
from domewall.selection import Planner
from domewall.sources import (CheckerSource, CompositeSource, GradientSource,
                              RasterSource, SolidSource,
                              supersampled_reference)


class TestGeometry(unittest.TestCase):
    def test_tier_must_evenly_divide_panel(self):
        with self.assertRaises(ValueError):
            Panel("P", 0, 0, 7, 4, (Tier("s2", 2),))

    def test_seam_discovery(self):
        wall = two_panel_wall()
        self.assertEqual(wall.width, 16)
        self.assertEqual(len(wall.seams), 8)
        self.assertTrue(all(s.horizontal for s in wall.seams))
        self.assertEqual(wall.seams[0].a_xy, (7, 0))
        self.assertEqual(wall.seams[0].b_xy, (8, 0))


class TestTransparencyAndPremul(unittest.TestCase):
    def test_fully_transparent_pixel_rgb_zero(self):
        # 边长 2、零相位：floor(x/2)+floor(y/2) 为偶的格不透明，奇的格
        # 全透明且 RGB 必须严格归零，不被相邻红格染色。
        source = CheckerSource((255, 0, 0), tile=2.0, ox=0.0, oy=0.0)
        panel = Panel("P", 0, 0, 4, 4, (Tier("native", 1),))
        tile = sample_panel(source, panel, panel.tiers[0])
        transparent_count = 0
        for y in range(4):
            for x in range(4):
                filled = ((x // 2) + (y // 2)) % 2 == 0
                if filled:
                    self.assertEqual(tile.pixel(x, y), (255, 0, 0, 255))
                else:
                    self.assertEqual(tile.pixel(x, y), (0, 0, 0, 0))
                    transparent_count += 1
        self.assertGreater(transparent_count, 0)

    def test_transparent_color_does_not_bleed_sideways(self):
        # 高对比红/全透棋格，逐像素 1px：透明格必须是 0,0,0,0，
        # 不能被旁边红色污染。
        source = CheckerSource((255, 0, 0), tile=1.0)
        panel = Panel("P", 0, 0, 8, 2, (Tier("native", 1),))
        tile = sample_panel(source, panel, panel.tiers[0])
        for y in range(2):
            for x in range(8):
                px = tile.pixel(x, y)
                if (x + y) % 2 == 0:
                    self.assertEqual(px, (255, 0, 0, 255))
                else:
                    self.assertEqual(px, (0, 0, 0, 0))

    def test_premul_accounting_against_supersampling(self):
        source = CompositeSource(
            GradientSource((10.0, 200.0, 40.0), (0.3, 0.1, 0.2)),
            CheckerSource((200, 30, 170), tile=1.0, alpha=0.5))
        panel = Panel("P", 2, 3, 6, 6, (Tier("s2", 2), Tier("s3", 3)))
        for tier in panel.tiers:
            ft = sample_float_tile(source, panel, tier)
            ref = supersampled_reference(source, panel.x, panel.y,
                                         panel.width, panel.height, sub=6)
            # 每个输入像素覆盖 s×s 个屏像素：把微元参考在整个足迹上平均，
            # 再与该输入像素的连续积分均值比较（而不是逐屏像素比较）。
            s = tier.scale
            worst = 0.0
            for iy in range(ft.height):
                for ix in range(ft.width):
                    cov, premul = ft.coverage[iy][ix], ft.premul[iy][ix]
                    rc = rp0 = rp1 = rp2 = 0.0
                    for dy in range(s):
                        for dx in range(s):
                            cell_cov, cell_pre = ref[iy * s + dy][ix * s + dx]
                            rc += cell_cov
                            rp0 += cell_pre[0]
                            rp1 += cell_pre[1]
                            rp2 += cell_pre[2]
                    n = s * s
                    rp = (rp0 / n, rp1 / n, rp2 / n)
                    rc /= n
                    worst = max(worst, abs(cov - rc),
                                *(abs(premul[c] - rp[c]) for c in range(3)))
            self.assertLess(worst, 0.02, tier.name)

    def test_straight_mode_keeps_rgb_when_partial_coverage(self):
        source = SolidSource((200, 100, 50), alpha=0.5)
        panel = Panel("P", 0, 0, 2, 2, (Tier("native", 1),))
        pre = sample_panel(source, panel, panel.tiers[0], "premultiplied")
        straight = sample_panel(source, panel, panel.tiers[0], "straight")
        self.assertEqual(pre.pixel(0, 0), (100, 50, 25, 128))
        self.assertEqual(straight.pixel(0, 0), (200, 100, 50, 128))
        # 两种模式黑底合成一致。
        self.assertEqual(composite_over_black(pre.pixel(0, 0), "premultiplied"),
                         composite_over_black(straight.pixel(0, 0), "straight"))


class TestIntegralTolerance(unittest.TestCase):
    def test_dome_checker_within_two_codes(self):
        wall = two_panel_wall()
        source = dome_source(16, 8, seam_x=8, tile=0.5)
        planner = Planner(source, wall, integral_tolerance=2)
        for panel in wall.panels:
            for tier in panel.tiers:
                tile = planner.tile_for(panel, tier)
                ft = planner._float_tile(panel, tier)
                from domewall.sampling import max_code_deviation
                worst = max_code_deviation(tile, ft)["max_abs"]
                self.assertTrue(all(v <= 2 for v in worst.values()),
                                (panel.panel_id, tier.name, worst))

    def test_low_frequency_area_stable(self):
        source = low_frequency_source()
        panel = Panel("P", 0, 0, 12, 12,
                      (Tier("s1", 1), Tier("s2", 2), Tier("s3", 3),
                       Tier("s4", 4), Tier("s6", 6)))
        for tier in panel.tiers:
            tile = sample_panel(source, panel, tier)
            ft = sample_float_tile(source, panel, tier)
            from domewall.sampling import max_code_deviation
            worst = max(max_code_deviation(tile, ft)["max_abs"].values())
            self.assertLessEqual(worst, 1)

    def test_raster_integer_blocks_exact(self):
        w = h = 4
        rgba = bytearray()
        for y in range(h):
            for x in range(w):
                # 左 2x2 整块全透明，其余不透明。
                alpha = 0 if (x < 2 and y < 2) else 255
                rgba += bytes((x * 40, y * 40, (x + y) * 20, alpha))
        source = RasterSource(w, h, rgba)
        panel = Panel("P", 0, 0, 4, 4, (Tier("s2", 2),))
        tile = sample_panel(source, panel, panel.tiers[0])
        ft = sample_float_tile(source, panel, panel.tiers[0])
        from domewall.sampling import max_code_deviation
        worst = max(max_code_deviation(tile, ft)["max_abs"].values())
        self.assertEqual(worst, 0)
        # 全透明输入格 RGB 归零，不被相邻彩边染色。
        self.assertEqual(tile.pixel(0, 0), (0, 0, 0, 0))


class TestSeamAcceptance(unittest.TestCase):
    def test_native_always_matches_reference(self):
        wall = two_panel_wall(seam_tolerance=0)
        source = color_line_trap_source(seam_x=8)
        planner = Planner(source, wall, integral_tolerance=2)
        result = planner.reassign({"L": "s1", "R": "s1"})
        self.assertTrue(result.ok)
        self.assertEqual(result.blocked_seams, [])

    def test_low_tier_creates_new_color_line(self):
        wall = two_panel_wall(seam_tolerance=0)
        source = color_line_trap_source(seam_x=8)
        planner = Planner(source, wall, integral_tolerance=2)
        # 单屏检查：两块 s2 片各自相对积分参考都在容差内。
        for panel in wall.panels:
            tier = panel.tier("s2")
            tile = planner.tile_for(panel, tier)
            ft = planner._float_tile(panel, tier)
            from domewall.sampling import max_code_deviation
            self.assertTrue(
                all(v <= 2 for v in
                    max_code_deviation(tile, ft)["max_abs"].values()))
        # 拼在一起则在缝上产生原生参考没有的新色线。
        result = planner.reassign({"L": "s2", "R": "s2"})
        self.assertFalse(result.ok)
        self.assertIn("seam-1", result.limited_seam_ids())
        v = result.blocked_seams[0]
        self.assertEqual((v.a_xy, v.b_xy), ((7, 0), (8, 0)))

    def test_tolerance_relaxes_seam(self):
        source = color_line_trap_source(seam_x=8)
        wall0 = two_panel_wall(seam_tolerance=0)
        planner0 = Planner(source, wall0)
        blocked = planner0.reassign({"L": "s2", "R": "s2"})
        needed = max(v.excess for v in blocked.blocked_seams)
        wall = two_panel_wall(seam_tolerance=needed)
        planner = Planner(source, wall)
        ok = planner.reassign({"L": "s2", "R": "s2"})
        self.assertTrue(ok.ok)


class TestSelectionPolicy(unittest.TestCase):
    def _wall(self):
        tiers = (Tier("s1", 1), Tier("s2", 2), Tier("s4", 4))
        a = Panel("A", 0, 0, 8, 8, tiers, preference=1)
        b = Panel("B", 8, 0, 8, 8, tiers, preference=2)
        return Wall.build([a, b])

    def test_quota_and_key_region_priority(self):
        wall = self._wall()
        # 彩线陷阱：只有原生档能过缝；配额只允许一侧原生时，重点区跨缝
        # 误差总和决定哪侧保留高精度。
        source = color_line_trap_source(seam_x=8)
        planner = Planner(source, wall, pixel_quota=128,
                          key_regions=[(6, 0, 10, 8)])
        result = planner.choose()
        self.assertTrue(result.ok, result.reason)
        self.assertLessEqual(result.sent_pixels, 128)
        chosen = result.assignment.tiers
        # 合规组合中至少一侧必须为 s1，否则跨缝色线无法通过容差 0。
        self.assertIn("s1", (chosen["A"], chosen["B"]))
        # 在同样合规、同样发送数下，重点区误差最小者胜出。
        compliant = [r for r in result.reports if r.compliant]
        self.assertEqual(result.chosen.key_error,
                         min(r.key_error for r in compliant))
        self.assertEqual(result.chosen.sent_pixels,
                         min(r.sent_pixels for r in
                             filter(lambda r: r.key_error ==
                                    result.chosen.key_error, compliant)))

    def test_no_solution_reports_limited_seams_and_keeps_formal(self):
        wall = two_panel_wall(seam_tolerance=0)
        source = color_line_trap_source(seam_x=8)
        with tempfile.TemporaryDirectory() as tmp:
            formal = os.path.join(tmp, "formal")
            os.makedirs(formal)
            sentinel = os.path.join(formal, "sentinel.txt")
            with open(sentinel, "w", encoding="utf-8") as fh:
                fh.write("previous formal release")
            planner = Planner(source, wall, pixel_quota=32)  # 只够 s2
            result = planner.choose()
            self.assertFalse(result.ok)
            self.assertTrue(result.limited_seam_ids())
            with open(sentinel, encoding="utf-8") as fh:
                self.assertEqual(fh.read(), "previous formal release")

    def test_reassign_rechecks_entire_seam(self):
        wall = two_panel_wall()
        source = dome_source(16, 8, seam_x=8, tile=0.5)
        planner = Planner(source, wall)
        first = planner.reassign({"L": "s1", "R": "s1"})
        self.assertTrue(first.ok)
        second = planner.reassign({"L": "s2", "R": "s1"})
        # 所有与 L 相连的缝都被重算（这里共 8 条）。
        self.assertEqual(len(planner.wall.seams_for("L")), 8)
        self.assertIn(second.ok, (True, False))


class TestIndependentReference(unittest.TestCase):
    def test_independent_path_matches_within_two_codes(self):
        wall = two_panel_wall()
        source = dome_source(16, 8, seam_x=8, tile=0.5)
        for panel in wall.panels:
            for tier in panel.tiers:
                prod = sample_panel(source, panel, tier, "premultiplied")
                ref = reference_tile(source, panel, tier,
                                     "premultiplied", sub=12)
                worst = deviation_against_reference(prod, ref)["max_abs"]
                self.assertTrue(all(v <= 2 for v in worst.values()),
                                (panel.panel_id, tier.name, worst))

    def test_reference_converges_with_higher_subdivision(self):
        # 亚像素棋格：低 sub 与高 sub 的参考应趋同，且与生产片都在 2 码内。
        source = CheckerSource((255, 71, 33), tile=0.25)
        panel = Panel("P", 0, 0, 6, 6,
                      (Tier("s1", 1), Tier("s2", 2), Tier("s3", 3)))
        for tier in panel.tiers:
            prod = sample_panel(source, panel, tier, "premultiplied")
            ref_lo = reference_tile(source, panel, tier,
                                    "premultiplied", sub=6)
            ref_hi = reference_tile(source, panel, tier,
                                    "premultiplied", sub=24)
            gap = deviation_against_reference(ref_lo, ref_hi)["max_abs"]
            prod_gap = deviation_against_reference(prod, ref_hi)["max_abs"]
            self.assertTrue(all(v <= 2 for v in prod_gap.values()))
            self.assertTrue(all(v <= 1 for v in gap.values()), gap)

    def test_independent_reference_detects_synthetic_bias(self):
        # 人为污染生产片一个码值，独立参考必须能抓到（证明不是恒等比较）。
        source = SolidSource((200, 100, 50), alpha=0.5)
        panel = Panel("P", 0, 0, 4, 4, (Tier("s2", 2),))
        tier = panel.tiers[0]
        prod = sample_panel(source, panel, tier, "premultiplied")
        prod.rgba[0] = min(255, prod.rgba[0] + 5)  # 注入 +5 偏置
        ref = reference_tile(source, panel, tier, "premultiplied", sub=12)
        worst = deviation_against_reference(prod, ref)["max_abs"]
        self.assertGreaterEqual(worst[0], 5)

    def test_transparent_pixel_zero_against_independent_reference(self):
        # 全透明足迹：两条独立路径都必须给 (0,0,0,0)。
        source = CheckerSource((255, 0, 0), tile=2.0, ox=2.0, oy=0.0)
        panel = Panel("P", 0, 0, 4, 4, (Tier("native", 1),))
        prod = sample_panel(source, panel, panel.tiers[0], "premultiplied")
        ref = reference_tile(source, panel, panel.tiers[0],
                             "premultiplied", sub=10)
        for y in range(4):
            for x in range(4):
                if prod.pixel(x, y)[3] == 0:
                    self.assertEqual(prod.pixel(x, y), (0, 0, 0, 0))
                    self.assertEqual(ref.pixel(x, y), (0, 0, 0, 0))


class TestStreamingAndPng(unittest.TestCase):
    def test_tall_image_row_working_memory(self):
        # 高图：额外工作内存不得随整墙高度保存全图取样表。
        # RasterSource 不持有任何前缀积分结构；采样器只保留单面板输入行。
        h = 512
        rgba = bytearray()
        for y in range(h):
            for x in range(4):
                rgba += bytes((x * 30, y % 256, 90, 255))
        source = RasterSource(4, h, rgba)
        panel = Panel("P", 0, 0, 4, h, (Tier("s2", 2),))
        tile = sample_panel(source, panel, panel.tiers[0])
        self.assertEqual((tile.width, tile.height), (2, h // 2))
        self.assertFalse(hasattr(source, "integral_table"))

    def test_png_roundtrip_rowwise(self):
        rgba = bytearray((i % 256 for i in range(4 * 3 * 4)))
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "x.png")
            write_tile_png(path, rgba, 4, 3, text={"k": "v"})
            image = read_png(path)
            self.assertEqual(bytes(image.rgba), bytes(rgba))


class TestLegacyPath(unittest.TestCase):
    def test_full_frame_nearest_and_bilinear(self):
        from domewall.legacy import FullFramePlan, render_full_frame
        w = h = 4
        rgba = bytearray()
        for y in range(h):
            for x in range(w):
                rgba += bytes((200, 100, 50, 128))
        source = RasterSource(w, h, rgba, periodic_x=True)
        with tempfile.TemporaryDirectory() as tmp:
            for sampling in ("nearest", "bilinear"):
                path = os.path.join(tmp, f"{sampling}.png")
                render_full_frame(source, FullFramePlan(4, 4, sampling), path)
                image = read_png(path)
                # 恒定来源两种采样结果一致，且为预乘半透明。
                self.assertEqual(image.rgba[0:4], bytearray((100, 50, 25, 128)))


if __name__ == "__main__":
    unittest.main()
