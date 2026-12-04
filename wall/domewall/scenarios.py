"""验收样片与场景构造。

包含三类馆方指定来源：
* 近天顶跨经缝的透明细棋格（相位可精确压在屏缝上）；
* 大面积低频区（缓慢渐变，检验面积加权稳定性）；
* 专门的“彩线陷阱”：两个档位单屏各自可用，拼起来出现新色线。
"""
from __future__ import annotations

from .geometry import Panel, Seam, Tier, Wall
from .sources import CheckerSource, CompositeSource, GradientSource, SolidSource


def dome_source(width: int, height: int, seam_x: int | None = None,
                tile: float = 0.5) -> CompositeSource:
    """近天顶取景：低频蓝紫穹顶 + 跨经缝透明细棋格。"""
    base = GradientSource((26.0, 34.0, 92.0), (0.02, 0.01, 0.03), alpha=1.0)
    if seam_x is None:
        seam_x = width // 2
    checker = CheckerSource((255, 214, 92), tile=tile, ox=seam_x, oy=0.0,
                            alpha=1.0)
    return CompositeSource(base, checker)


def low_frequency_source() -> GradientSource:
    return GradientSource((40.0, 80.0, 120.0), (0.05, -0.02, 0.015))


def two_panel_wall(seam_tolerance: int = 0,
                   scales=(1, 2)) -> Wall:
    tiers = tuple(Tier(f"s{s}", s) for s in scales)
    left = Panel("L", 0, 0, 8, 8, tiers, preference=0)
    right = Panel("R", 8, 0, 8, 8, tiers, preference=0)
    wall = Wall.build([left, right])
    # 覆写容差
    seams = tuple(Seam(s.seam_id, s.a_panel, s.a_xy, s.b_panel, s.b_xy,
                       seam_tolerance, s.horizontal) for s in wall.seams)
    return Wall(wall.panels, seams, wall.width, wall.height)


def color_line_trap_source(seam_x: int = 8) -> CompositeSource:
    """细棋格正好跨屏缝：偶数屏像素不透明、奇数像素全透明。

    低档（scale=2）会把缝两侧各 2 个屏像素平均成同一个输入像素，
    单屏看是均匀的半透明色块；两侧因相位相反得到不同颜色，拼到一起
    就在缝上出现原生参考不存在的新色线。
    """
    base = SolidSource((12, 16, 28), alpha=1.0)
    checker = CheckerSource((255, 0, 0), tile=1.0, ox=seam_x, oy=0.0)
    return CompositeSource(base, checker)
