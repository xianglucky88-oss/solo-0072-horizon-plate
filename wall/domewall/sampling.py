"""按面板实际位置取样，输出设备真正接收的输入片。

核心约束
--------
1. 同一张穹顶取景：面板 (px,py) 上的屏像素对应墙坐标同一位置，不重取景。
2. 档位 scale=s 时，输入像素宽高均为 s，覆盖墙矩形
   [px+s*j, px+s*(j+1)) × [py+s*i, py+s*(i+1))。
3. 设备用最近邻等倍放大：每个输入像素在屏上铺满 s×s 个屏像素。
4. 颜色按“覆盖面积”加权，全透明 RGB 归零；全程核算预乘颜色与覆盖。

流式处理
--------
:func:`sample_panel` 按墙坐标行推进，只为当前面板保存输入像素行的累加器，
不保存随整墙高度增长的全图取样表。
"""
from __future__ import annotations

from dataclasses import dataclass

from .codec import COLOR_MODES, CoverageSample, RGBA
from .geometry import Panel, Tier
from .sources import Source


@dataclass
class Tile:
    panel_id: str
    tier_name: str
    scale: int
    width: int
    height: int
    mode: str
    rgba: bytearray          # 行优先 RGBA，真实可发送输入片
    panel_x: int
    panel_y: int

    def pixel(self, ix: int, iy: int) -> RGBA:
        k = (iy * self.width + ix) * 4
        return tuple(self.rgba[k:k + 4])  # type: ignore[return-value]

    def screen_pixel(self, sx: int, sy: int) -> RGBA:
        """设备最近邻放大后，屏上局部坐标 (sx,sy) 看到的输入像素。"""
        ix = min(self.width - 1, sx // self.scale)
        iy = min(self.height - 1, sy // self.scale)
        return self.pixel(ix, iy)


@dataclass
class FloatTile:
    """未取整的连续积分结果，供高密度参考与误差核算使用。"""

    panel_id: str
    scale: int
    width: int
    height: int
    panel_x: int
    panel_y: int
    coverage: list[list[float]]
    premul: list[list[tuple[float, float, float]]]

    def screen_value(self, sx: int, sy: int) -> tuple[float, tuple[float, float, float]]:
        ix = min(self.width - 1, sx // self.scale)
        iy = min(self.height - 1, sy // self.scale)
        return self.coverage[iy][ix], self.premul[iy][ix]


def sample_float_tile(source: Source, panel: Panel, tier: Tier) -> FloatTile:
    """连续积分版输入片（不取整），按行流式累加。

    原生参考档（scale=1）允许不属于面板档位列表；其余档位必须是面板档位。
    """
    if tier.scale != 1 and tier not in panel.tiers:
        raise ValueError(f"档位 {tier.name} 不属于面板 {panel.panel_id}")
    if panel.width % tier.scale or panel.height % tier.scale:
        raise ValueError("档位放大倍数必须整除面板屏上矩形")
    in_w, in_h = panel.input_size(tier)
    s = tier.scale
    coverage_rows: list[list[float]] = []
    premul_rows: list[list[tuple[float, float, float]]] = []
    for iy in range(in_h):
        cov_row = [0.0] * in_w
        pre_row = [(0.0, 0.0, 0.0) for _ in range(in_w)]
        y0 = panel.y + iy * s
        y1 = y0 + s
        for ix in range(in_w):
            x0 = panel.x + ix * s
            x1 = x0 + s
            part = source.clipped_integral(float(x0), float(y0),
                                           float(x1), float(y1))
            area = float(s * s)
            cov_row[ix] = part.alpha / area
            pre_row[ix] = tuple(v / area for v in part.premul)
        coverage_rows.append(cov_row)
        premul_rows.append(pre_row)
    return FloatTile(panel.panel_id, s, in_w, in_h, panel.x, panel.y,
                     coverage_rows, premul_rows)


def sample_panel(source: Source, panel: Panel, tier: Tier,
                 mode: str = "premultiplied") -> Tile:
    """生成真实输入片。整数 scale 下逐输入像素一次面积积分。"""
    if mode not in COLOR_MODES:
        raise ValueError(f"未知颜色模式 {mode}")
    ft = sample_float_tile(source, panel, tier)
    out = bytearray(ft.width * ft.height * 4)
    k = 0
    for iy in range(ft.height):
        for ix in range(ft.width):
            sample = CoverageSample(float(tier.scale * tier.scale),
                                    ft.coverage[iy][ix],
                                    ft.premul[iy][ix])
            r, g, b, a = sample.encode(mode)
            out[k:k + 4] = bytes((r, g, b, a))
            k += 4
    return Tile(panel.panel_id, tier.name, tier.scale, ft.width, ft.height,
                mode, out, panel.x, panel.y)


def float_to_tile(ft: FloatTile, tier_name: str, mode: str,
                  panel_id: str) -> Tile:
    if mode not in COLOR_MODES:
        raise ValueError(f"未知颜色模式 {mode}")
    out = bytearray(ft.width * ft.height * 4)
    k = 0
    for iy in range(ft.height):
        for ix in range(ft.width):
            sample = CoverageSample(float(ft.scale * ft.scale),
                                    ft.coverage[iy][ix], ft.premul[iy][ix])
            r, g, b, a = sample.encode(mode)
            out[k:k + 4] = bytes((r, g, b, a))
            k += 4
    return Tile(panel_id, tier_name, ft.scale, ft.width, ft.height, mode,
                out, ft.panel_x, ft.panel_y)


def native_reference_tile(source: Source, panel: Panel,
                          mode: str = "premultiplied") -> Tile:
    """整块面板原生分辨率（scale=1）参考片。"""
    native = Tier("native-reference", 1)
    return sample_panel(source, panel, native, mode)


def max_code_deviation(tile: Tile, reference: FloatTile,
                       channels=(0, 1, 2, 3)) -> dict:
    """实际可发送图相对连续高密度参考的每通道最大码值偏差。

    参考按与输出相同的预乘/直通约定取整后比较；透明像素的 RGB 都必须为 0。
    """
    if tile.width != reference.width or tile.height != reference.height:
        raise ValueError("参考与输入片尺寸不一致")
    worst = {c: 0 for c in channels}
    where = {c: None for c in channels}
    for iy in range(tile.height):
        for ix in range(tile.width):
            ref_sample = CoverageSample(float(tile.scale * tile.scale),
                                        reference.coverage[iy][ix],
                                        reference.premul[iy][ix])
            ref = ref_sample.encode(tile.mode)
            got = tile.pixel(ix, iy)
            for c in channels:
                d = abs(got[c] - ref[c])
                if d > worst[c]:
                    worst[c] = d
                    where[c] = (ix, iy)
    return {"max_abs": worst, "where": where}
