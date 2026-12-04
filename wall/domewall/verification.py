"""独立高密度积分参考与 ±2 码值验收。

这条路径刻意与生产取样路径（sources 上的解析/逐格面积积分）分开实现：
它把每个输入像素足迹切成 sub×sub 个微元，逐微元调用来源积分后做面积
平均，再按与设备一致的规则取整。用它和真实可发送输入片逐通道比较，
才能发现生产路径自身的实现错误，而不是恒等比较。
"""
from __future__ import annotations

from .codec import CoverageSample
from .geometry import Panel, Tier
from .sampling import Tile
from .sources import Source


def reference_tile(source: Source, panel: Panel, tier: Tier,
                   mode: str, sub: int = 12) -> Tile:
    """独立高密度积分参考输入片（与生产取样分开的实现）。"""
    if sub < 1:
        raise ValueError("sub 必须为正整数")
    in_w, in_h = panel.input_size(tier)
    s = tier.scale
    out = bytearray(in_w * in_h * 4)
    step = s / sub  # 每维 sub 个微元，铺满整个 s×s 足迹
    k = 0
    for iy in range(in_h):
        for ix in range(in_w):
            x0 = panel.x + ix * s
            y0 = panel.y + iy * s
            alpha = 0.0
            premul = [0.0, 0.0, 0.0]
            for jy in range(sub):
                for jx in range(sub):
                    part = source.clipped_integral(
                        x0 + jx * step, y0 + jy * step,
                        x0 + (jx + 1) * step, y0 + (jy + 1) * step)
                    alpha += part.alpha
                    for c in range(3):
                        premul[c] += part.premul[c]
            n = sub * sub
            # 微元积分已含微元面积 step²；足迹总面积为 s²，
            # 故面积平均 = 积分和 / s²（不是 /n，/n 会漏掉 step² 因子）。
            footprint_area = float(s * s)
            coverage = alpha / footprint_area
            mean_premul = tuple(v / footprint_area for v in premul)
            sample = CoverageSample(float(s * s), coverage, mean_premul)
            out[k:k + 4] = bytes(sample.encode(mode))
            k += 4
    return Tile(panel.panel_id, tier.name, s, in_w, in_h, mode, out,
                panel.x, panel.y)


def deviation_against_reference(tile: Tile, reference: Tile,
                                channels=(0, 1, 2, 3)) -> dict:
    """真实输入片相对独立高密度参考的每通道最大绝对码值偏差。"""
    if tile.width != reference.width or tile.height != reference.height:
        raise ValueError("参考与输入片尺寸不一致")
    if tile.mode != reference.mode:
        raise ValueError("颜色模式不一致，无法直接比较码值")
    worst = {c: 0 for c in channels}
    where = {c: None for c in channels}
    for iy in range(tile.height):
        for ix in range(tile.width):
            got = tile.pixel(ix, iy)
            want = reference.pixel(ix, iy)
            for c in channels:
                d = abs(got[c] - want[c])
                if d > worst[c]:
                    worst[c] = d
                    where[c] = (ix, iy)
    return {"max_abs": worst, "where": where}
