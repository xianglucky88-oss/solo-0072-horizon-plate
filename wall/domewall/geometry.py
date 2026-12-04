"""拼墙几何：屏上矩形固定，所有面板共享同一张穹顶取景。

坐标约定：墙坐标 (x, y) 与“原生整图”像素网格一一对应，像素是左闭右开的
单位方格，例如屏像素 (x, y) 覆盖 [x, x+1) × [y, y+1)。面板矩形同样落在
整数网格上，不允许面板重新取景。
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Tier:
    """一档输入分辨率。scale 为设备最近邻等倍放大倍数（正整数）。"""

    name: str
    scale: int

    def __post_init__(self) -> None:
        if not isinstance(self.scale, int) or self.scale < 1:
            raise ValueError("放大倍数必须是 >=1 的整数")
        if not self.name:
            raise ValueError("档位需要名称")


@dataclass(frozen=True)
class Panel:
    panel_id: str
    x: int
    y: int
    width: int
    height: int
    tiers: tuple[Tier, ...]
    preference: int = 0

    def __post_init__(self) -> None:
        for name in ("width", "height", "x", "y"):
            value = getattr(self, name)
            if not isinstance(value, int) or value < 0:
                raise ValueError(f"{name} 必须是非负整数")
        if self.width < 1 or self.height < 1:
            raise ValueError("面板屏上矩形不能为空")
        if not self.tiers:
            raise ValueError("面板至少需要一档")
        scales = [t.scale for t in self.tiers]
        if any(self.width % s or self.height % s for s in scales):
            raise ValueError("输入分辨率必须整除屏上矩形（只支持等倍放大）")
        if len(set(scales)) != len(scales):
            raise ValueError("同一面板的档位放大倍数不能重复")

    @property
    def native_scale(self) -> int:
        return min(t.scale for t in self.tiers)

    def tier(self, name: str) -> Tier:
        for tier in self.tiers:
            if tier.name == name:
                return tier
        raise KeyError(f"面板 {self.panel_id} 没有档位 {name}")

    def input_size(self, tier: Tier) -> tuple[int, int]:
        return self.width // tier.scale, self.height // tier.scale

    def input_pixels(self, tier: Tier) -> int:
        w, h = self.input_size(tier)
        return w * h


@dataclass(frozen=True)
class Seam:
    """一条屏缝。a/b 为缝两侧的相邻屏像素（同一行或同一列）。"""

    seam_id: str
    a_panel: str
    a_xy: tuple[int, int]
    b_panel: str
    b_xy: tuple[int, int]
    tolerance: int
    horizontal: bool  # True: 左右相邻，比较 x 方向；False: 上下相邻


@dataclass
class Wall:
    panels: tuple[Panel, ...]
    seams: tuple[Seam, ...]
    width: int
    height: int

    @classmethod
    def build(cls, panels: list[Panel], seam_tolerance: dict[str, int] | int = 0,
              gap: int = 0) -> "Wall":
        """从面板矩形自动发现屏缝。

        gap=0 时只把正好贴边的像素视为相邻；馆方若有物理缝宽，可显式给
        seam 列表。seam_tolerance 可用 {seam_id: tol} 或统一整数。
        """
        if not panels:
            raise ValueError("至少需要一块面板")
        bounds_x = max(p.x + p.width for p in panels)
        bounds_y = max(p.y + p.height for p in panels)
        min_x = min(p.x for p in panels)
        min_y = min(p.y for p in panels)
        if min_x != 0 or min_y != 0:
            raise ValueError("拼墙包围盒必须从 (0,0) 开始")
        ids = [p.panel_id for p in panels]
        if len(set(ids)) != len(ids):
            raise ValueError("面板 id 不能重复")

        by_id = {p.panel_id: p for p in panels}
        seams: list[Seam] = []
        seen: set[tuple] = set()

        def tol_for(seam_id: str) -> int:
            if isinstance(seam_tolerance, dict):
                value = seam_tolerance.get(seam_id, 0)
            else:
                value = seam_tolerance
            if not isinstance(value, int) or value < 0:
                raise ValueError("屏缝容差必须是非负整数")
            return value

        for i, pa in enumerate(panels):
            for pb in panels[i + 1:]:
                # 竖直公共边：pa 在左、pb 在右（允许交换）
                pairs = _edge_overlap(pa, pb, vertical=True, gap=gap)
                for kind, a_panel, a, b_panel, b in pairs:
                    key = tuple(sorted((a_panel + str(a), b_panel + str(b))))
                    if key in seen:
                        continue
                    seen.add(key)
                    seam_id = f"seam-{len(seams) + 1}"
                    seams.append(Seam(seam_id, a_panel, a, b_panel, b,
                                      tol_for(seam_id), horizontal=True))
                # 水平公共边：pa 在上、pb 在下
                pairs = _edge_overlap(pa, pb, vertical=False, gap=gap)
                for kind, a_panel, a, b_panel, b in pairs:
                    key = tuple(sorted((a_panel + str(a), b_panel + str(b))))
                    if key in seen:
                        continue
                    seen.add(key)
                    seam_id = f"seam-{len(seams) + 1}"
                    seams.append(Seam(seam_id, a_panel, a, b_panel, b,
                                      tol_for(seam_id), horizontal=False))
        return cls(tuple(panels), tuple(seams), bounds_x, bounds_y)

    def panel(self, panel_id: str) -> Panel:
        for panel in self.panels:
            if panel.panel_id == panel_id:
                return panel
        raise KeyError(panel_id)

    def seams_for(self, panel_id: str) -> list[Seam]:
        return [s for s in self.seams if s.a_panel == panel_id or s.b_panel == panel_id]


def _edge_overlap(pa: Panel, pb: Panel, vertical: bool, gap: int):
    """返回 (方向占位, 左/上方面板, 像素, 右/下方面板, 像素) 相邻对。"""
    out = []
    if vertical:
        if pa.y < pb.y + pb.height and pb.y < pa.y + pa.height:
            lo = max(pa.y, pb.y)
            hi = min(pa.y + pa.height, pb.y + pb.height)
            if pa.x + pa.width + gap == pb.x:
                for y in range(lo, hi):
                    out.append(("v", pa.panel_id, (pa.x + pa.width - 1, y),
                                pb.panel_id, (pb.x, y)))
            elif pb.x + pb.width + gap == pa.x:
                for y in range(lo, hi):
                    out.append(("v", pb.panel_id, (pb.x + pb.width - 1, y),
                                pa.panel_id, (pa.x, y)))
    else:
        if pa.x < pb.x + pb.width and pb.x < pa.x + pa.width:
            lo = max(pa.x, pb.x)
            hi = min(pa.x + pa.width, pb.x + pb.width)
            if pa.y + pa.height + gap == pb.y:
                for x in range(lo, hi):
                    out.append(("h", pa.panel_id, (x, pa.y + pa.height - 1),
                                pb.panel_id, (x, pb.y)))
            elif pb.y + pb.height + gap == pa.y:
                for x in range(lo, hi):
                    out.append(("h", pb.panel_id, (x, pb.y + pb.height - 1),
                                pa.panel_id, (x, pa.y)))
    return out
