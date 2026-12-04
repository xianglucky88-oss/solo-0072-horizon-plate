"""屏缝验收：缝两侧相邻屏像素的通道差必须与原生整图参考一致到容差内。

切换任一档位后，与该面板相连的整条屏缝都要重新核对（见 selection 模块的
组合式重算，本模块只提供无状态检查，便于逐缝给出受限位置）。
"""
from __future__ import annotations

from dataclasses import dataclass

from .geometry import Seam, Wall
from .sampling import Tile


@dataclass
class SeamViolation:
    seam_id: str
    a_panel: str
    a_xy: tuple[int, int]
    b_panel: str
    b_xy: tuple[int, int]
    channel: int
    wall_diff: int
    reference_diff: int
    excess: int


def _diff(a: tuple[int, int, int, int],
          b: tuple[int, int, int, int], channel: int) -> int:
    """有符号通道差，顺序固定为 a 减 b；两侧同时比较同一顺序。"""
    return a[channel] - b[channel]


def check_seam(seam: Seam, wall: Wall, tiles: dict[str, Tile],
               native: dict[str, Tile], channels=(0, 1, 2, 3)) -> list[SeamViolation]:
    ta = tiles[seam.a_panel]
    tb = tiles[seam.b_panel]
    ra = native[seam.a_panel]
    rb = native[seam.b_panel]
    violations: list[SeamViolation] = []
    ax, ay = seam.a_xy
    bx, by = seam.b_xy
    pa = wall.panel(seam.a_panel)
    pb = wall.panel(seam.b_panel)
    ga = ta.screen_pixel(ax - pa.x, ay - pa.y)
    gb = tb.screen_pixel(bx - pb.x, by - pb.y)
    na = ra.screen_pixel(ax - pa.x, ay - pa.y)
    nb = rb.screen_pixel(bx - pb.x, by - pb.y)
    for c in channels:
        wall_d = _diff(ga, gb, c)
        ref_d = _diff(na, nb, c)
        excess = abs(wall_d - ref_d) - seam.tolerance
        if excess > 0:
            violations.append(SeamViolation(
                seam.seam_id, seam.a_panel, seam.a_xy, seam.b_panel,
                seam.b_xy, c, wall_d, ref_d, excess))
    return violations


def check_all_seams(wall: Wall, tiles: dict[str, Tile],
                    native: dict[str, Tile],
                    channels=(0, 1, 2, 3)) -> list[SeamViolation]:
    out: list[SeamViolation] = []
    for seam in wall.seams:
        out.extend(check_seam(seam, wall, tiles, native, channels))
    return out


def check_seams_for_panel(panel_id: str, wall: Wall, tiles: dict[str, Tile],
                          native: dict[str, Tile],
                          channels=(0, 1, 2, 3)) -> list[SeamViolation]:
    """指定档切换后重新核对相连的整条屏缝。"""
    out: list[SeamViolation] = []
    for seam in wall.seams_for(panel_id):
        out.extend(check_seam(seam, wall, tiles, native, channels))
    return out
