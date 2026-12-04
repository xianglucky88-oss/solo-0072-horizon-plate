"""档位选择、配额核算与屏缝合规策略。

流程（对应馆方要求）
--------------------
1. 枚举各面板档位组合，先过滤发送像素总数超配额的组合；
2. 每块面板的真实输入片与“约定高密度积分参考”逐通道比较，超过
   ``integral_tolerance``（默认 2 个码值）即不合规；
3. 用原生整图参考核对所有屏缝；切换档位后相连整条屏缝重算；
4. 在全部合规组合中，先选重点区显示误差总和最小者；再按发送像素数、
   馆方偏好（preference 越小越优先）、字典序稳定打破平局；
5. 配额内无合规解时，报告受限屏缝与超差位置，不覆盖上次正式面板片。
"""
from __future__ import annotations

import itertools
from dataclasses import dataclass, field

from .codec import COLOR_MODES
from .geometry import Panel, Tier, Wall
from .sampling import (FloatTile, Tile, float_to_tile,
                       native_reference_tile, sample_float_tile)
from .seams import SeamViolation, check_all_seams
from .sources import Source
from .verification import deviation_against_reference, reference_tile


@dataclass
class Assignment:
    tiers: dict[str, str]

    def sent_pixels(self, wall: Wall) -> int:
        total = 0
        for panel in wall.panels:
            total += panel.input_pixels(panel.tier(self.tiers[panel.panel_id]))
        return total


@dataclass
class ComboReport:
    assignment: Assignment
    sent_pixels: int
    integral_ok: bool
    integral_worst: dict
    seam_violations: list[SeamViolation]
    key_error: int | None = None

    @property
    def compliant(self) -> bool:
        return self.integral_ok and not self.seam_violations


@dataclass
class SelectionResult:
    ok: bool
    assignment: Assignment | None
    tiles: dict[str, Tile] | None
    native_tiles: dict[str, Tile]
    sent_pixels: int
    pixel_quota: int
    chosen: ComboReport | None
    blocked_seams: list[SeamViolation]
    reports: list[ComboReport] = field(default_factory=list)
    reason: str = ""

    def limited_seam_ids(self) -> list[str]:
        seen: list[str] = []
        for v in self.blocked_seams:
            if v.seam_id not in seen:
                seen.append(v.seam_id)
        return seen


class Planner:
    def __init__(self, source: Source, wall: Wall,
                 pixel_quota: int | None = None,
                 integral_tolerance: int = 2,
                 color_mode: str = "premultiplied",
                 key_regions: list[tuple[int, int, int, int]] | None = None,
                 channels=(0, 1, 2, 3),
                 max_combos: int = 20000,
                 ref_sub: int = 12):
        if color_mode not in COLOR_MODES:
            raise ValueError("未知颜色模式")
        if integral_tolerance < 0:
            raise ValueError("积分容差不能为负")
        self.source = source
        self.wall = wall
        self.pixel_quota = pixel_quota
        self.integral_tolerance = integral_tolerance
        self.color_mode = color_mode
        self.key_regions = key_regions or []
        self.channels = tuple(channels)
        self.max_combos = max_combos
        self.ref_sub = ref_sub
        self._float_cache: dict[tuple[str, str], FloatTile] = {}
        self._tile_cache: dict[tuple[str, str], Tile] = {}
        self._ref_cache: dict[tuple[str, str], Tile] = {}
        self.native_tiles = {
            p.panel_id: native_reference_tile(source, p, color_mode)
            for p in wall.panels
        }

    def _float_tile(self, panel: Panel, tier: Tier) -> FloatTile:
        key = (panel.panel_id, tier.name)
        if key not in self._float_cache:
            self._float_cache[key] = sample_float_tile(self.source, panel, tier)
        return self._float_cache[key]

    def tile_for(self, panel: Panel, tier: Tier) -> Tile:
        key = (panel.panel_id, tier.name)
        if key not in self._tile_cache:
            ft = self._float_tile(panel, tier)
            self._tile_cache[key] = float_to_tile(
                ft, tier.name, self.color_mode, panel.panel_id)
        return self._tile_cache[key]

    def reference_tile_for(self, panel: Panel, tier: Tier) -> Tile:
        """独立高密度积分参考（与生产取样不同实现），带缓存。"""
        key = (panel.panel_id, tier.name)
        if key not in self._ref_cache:
            self._ref_cache[key] = reference_tile(
                self.source, panel, tier, self.color_mode, sub=self.ref_sub)
        return self._ref_cache[key]

    def _integral_report(self, panel: Panel, tier: Tier) -> tuple[bool, dict]:
        tile = self.tile_for(panel, tier)
        ref = self.reference_tile_for(panel, tier)
        dev = deviation_against_reference(tile, ref, self.channels)
        ok = all(d <= self.integral_tolerance for d in dev["max_abs"].values())
        return ok, dev

    def evaluate(self, assignment: Assignment) -> ComboReport:
        tiles: dict[str, Tile] = {}
        integral_worst: dict = {}
        integral_ok = True
        for panel in self.wall.panels:
            tier = panel.tier(assignment.tiers[panel.panel_id])
            ok, dev = self._integral_report(panel, tier)
            integral_ok = integral_ok and ok
            integral_worst[panel.panel_id] = dev
            tiles[panel.panel_id] = self.tile_for(panel, tier)
        violations = check_all_seams(self.wall, tiles, self.native_tiles,
                                     self.channels)
        report = ComboReport(assignment, assignment.sent_pixels(self.wall),
                             integral_ok, integral_worst, violations)
        if report.compliant:
            report.key_error = self.key_region_error(tiles)
        return report

    def key_region_error(self, tiles: dict[str, Tile]) -> int:
        """重点区屏上显示误差总和（最近邻放大后的码值绝对差）。

        与原生参考逐屏像素比较，按区域面积累计；流式逐区域累加，不保存
        整墙误差表。
        """
        total = 0
        for x0, y0, x1, y1 in self.key_regions:
            for y in range(y0, y1):
                for x in range(x0, x1):
                    panel = _panel_at(self.wall, x, y)
                    if panel is None:
                        continue
                    tile = tiles[panel.panel_id]
                    ref = self.native_tiles[panel.panel_id]
                    got = tile.screen_pixel(x - panel.x, y - panel.y)
                    want = ref.screen_pixel(x - panel.x, y - panel.y)
                    for c in self.channels:
                        total += abs(got[c] - want[c])
        return total

    def _rank(self, report: ComboReport) -> tuple:
        wall = self.wall
        pref = 0
        for panel in wall.panels:
            tier = panel.tier(report.assignment.tiers[panel.panel_id])
            pref += panel.preference * tier.scale
        return (report.key_error if report.key_error is not None else 10**18,
                report.sent_pixels, pref,
                tuple(sorted(report.assignment.tiers.items())))

    def choose(self) -> SelectionResult:
        option_lists = [
            [t.name for t in panel.tiers] for panel in self.wall.panels
        ]
        combos = list(itertools.product(*option_lists))
        if len(combos) > self.max_combos:
            raise ValueError(f"组合数 {len(combos)} 超过 {self.max_combos}，"
                             "请增加每档约束或分墙处理")
        reports: list[ComboReport] = []
        quota_blocked = 0
        for combo in combos:
            assignment = Assignment({
                panel.panel_id: tier_name
                for panel, tier_name in zip(self.wall.panels, combo)
            })
            sent = assignment.sent_pixels(self.wall)
            if self.pixel_quota is not None and sent > self.pixel_quota:
                quota_blocked += 1
                continue
            reports.append(self.evaluate(assignment))
        compliant = [r for r in reports if r.compliant]
        if not compliant:
            blocked: list[SeamViolation] = []
            for report in reports:
                blocked.extend(report.seam_violations)
            reason = "配额内无合规组合"
            if not reports:
                reason = (f"全部 {len(combos)} 个组合均超过像素配额"
                          f"（{self.pixel_quota}）")
            return SelectionResult(
                False, None, None, self.native_tiles, 0,
                self.pixel_quota or -1, None, blocked, reports, reason)
        best = min(compliant, key=self._rank)
        tiles = {
            p.panel_id: self.tile_for(p, p.tier(best.assignment.tiers[p.panel_id]))
            for p in self.wall.panels
        }
        return SelectionResult(
            True, best.assignment, tiles, self.native_tiles,
            best.sent_pixels, self.pixel_quota or -1, best,
            [], reports, "ok")

    def reassign(self, tier_names: dict[str, str]) -> SelectionResult:
        """切换到指定档位，并重新核对相连整条屏缝。"""
        assignment = Assignment(dict(tier_names))
        for panel in self.wall.panels:
            if panel.panel_id not in assignment.tiers:
                raise ValueError(f"缺少面板 {panel.panel_id} 的档位")
            panel.tier(assignment.tiers[panel.panel_id])
        if self.pixel_quota is not None and \
           assignment.sent_pixels(self.wall) > self.pixel_quota:
            return SelectionResult(
                False, assignment, None, self.native_tiles,
                assignment.sent_pixels(self.wall), self.pixel_quota, None,
                [], [], "指定档位超过像素配额")
        tiles = {
            p.panel_id: self.tile_for(p, p.tier(assignment.tiers[p.panel_id]))
            for p in self.wall.panels
        }
        # 每条相连屏缝整条重算（check_all_seams 逐缝无状态，等价且可定位）。
        violations = check_all_seams(self.wall, tiles, self.native_tiles,
                                     self.channels)
        integral_worst = {}
        integral_ok = True
        for panel in self.wall.panels:
            tier = panel.tier(assignment.tiers[panel.panel_id])
            ok, dev = self._integral_report(panel, tier)
            integral_ok = integral_ok and ok
            integral_worst[panel.panel_id] = dev
        report = ComboReport(assignment, assignment.sent_pixels(self.wall),
                             integral_ok, integral_worst, violations)
        if report.compliant:
            report.key_error = self.key_region_error(tiles)
            return SelectionResult(
                True, assignment, tiles, self.native_tiles,
                report.sent_pixels, self.pixel_quota or -1, report,
                [], [report], "ok")
        return SelectionResult(
            False, assignment, None, self.native_tiles,
            report.sent_pixels, self.pixel_quota or -1, report,
            violations, [report], "指定档位未通过屏缝/积分验收")


def _panel_at(wall: Wall, x: int, y: int) -> Panel | None:
    for panel in wall.panels:
        if panel.x <= x < panel.x + panel.width and \
           panel.y <= y < panel.y + panel.height:
            return panel
    return None
