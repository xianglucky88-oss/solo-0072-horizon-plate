"""旧整图取景路径：不经过拼墙分档，直接输出整张原生取景。

保留与既有穹顶取景台一致的两种采样：最近点与透明度参与的双线性。
经度方向周期索引，钳住接缝会丢掉另一侧纹素。
"""
from __future__ import annotations

from dataclasses import dataclass

from .codec import round_code
from .png import ProgressivePNGWriter
from .sources import RasterSource


@dataclass
class FullFramePlan:
    width: int
    height: int
    sampling: str  # "nearest" | "bilinear"
    color_mode: str = "premultiplied"


def _index(source: RasterSource, ix: int, iy: int) -> int:
    if source.periodic_x:
        ix %= source.width
    iy = min(max(iy, 0), source.height - 1)
    ix = min(max(ix, 0), source.width - 1)
    return (iy * source.width + ix) * 4


def _nearest(source: RasterSource, u: float, v: float) -> tuple[int, int, int, int]:
    ix = int(u * source.width)
    iy = int(v * source.height)
    k = _index(source, ix, iy)
    r, g, b, a = source.data[k:k + 4]
    af = a / 255.0
    if a == 0:
        return 0, 0, 0, 0
    return round_code(r * af), round_code(g * af), round_code(b * af), a


def _bilinear(source: RasterSource, u: float, v: float) -> tuple[int, int, int, int]:
    x = u * source.width - 0.5
    y = v * source.height - 0.5
    ix, iy = int(x // 1), int(y // 1)
    dx, dy = x - ix, y - iy
    corners = [(ix, iy), (ix + 1, iy), (ix, iy + 1), (ix + 1, iy + 1)]
    weights = ((1 - dx) * (1 - dy), dx * (1 - dy),
               (1 - dx) * dy, dx * dy)
    alpha_sum = 0.0
    premul = [0.0, 0.0, 0.0]
    for (cx, cy), w in zip(corners, weights):
        k = _index(source, cx, cy)
        r, g, b, a = source.data[k:k + 4]
        af = a / 255.0 * w
        alpha_sum += af
        premul[0] += r * af
        premul[1] += g * af
        premul[2] += b * af
    if alpha_sum <= 0:
        return 0, 0, 0, 0
    return (round_code(premul[0]), round_code(premul[1]),
            round_code(premul[2]), round_code(alpha_sum * 255.0))


def render_full_frame(source: RasterSource, plan: FullFramePlan,
                      path: str) -> None:
    if plan.sampling not in ("nearest", "bilinear"):
        raise ValueError("旧整图取景只支持 nearest/bilinear")
    with ProgressivePNGWriter(path, plan.width, plan.height,
                              text={"domewall-legacy": plan.sampling}) as png:
        for y in range(plan.height):
            v = (y + 0.5) / plan.height
            row = bytearray()
            for x in range(plan.width):
                u = (x + 0.5) / plan.width
                if plan.sampling == "nearest":
                    px = _nearest(source, u, v)
                else:
                    px = _bilinear(source, u, v)
                row.extend(px)
            png.write_row(row)
