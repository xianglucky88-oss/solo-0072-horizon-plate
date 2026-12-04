"""可积分的穹顶取景来源。

所有来源都在“墙坐标/原生整图像素网格”上定义，接口只回答任意矩形
[x0,x1)×[y0,y1) 内的连续积分：

* 覆盖积分 ∫a 与预乘颜色积分 ∫(R*a, G*a, B*a)；
* 不做重新取景，取样几何完全由调用方按面板实际位置给出；
* 栅格来源在像素方格内按常数处理，并可做周期经度（与旧整图取景一致）。

来源数据属于不可信输入时，调用方应从独立目录读取路径并用 -I 运行。
"""
from __future__ import annotations

import math
from dataclasses import dataclass



@dataclass(frozen=True)
class Integral:
    area: float
    alpha: float          # ∫ a dA，a∈[0,1]
    premul: tuple[float, float, float]  # ∫ (r*a,g*a,b*a) dA，码值

    @property
    def coverage(self) -> float:
        return self.alpha / self.area if self.area > 0 else 0.0

    @property
    def mean_premul(self) -> tuple[float, float, float]:
        if self.area <= 0:
            return 0.0, 0.0, 0.0
        return tuple(v / self.area for v in self.premul)


ZERO = Integral(0.0, 0.0, (0.0, 0.0, 0.0))


class Source:
    def integrate(self, x0: float, y0: float, x1: float, y1: float) -> Integral:
        raise NotImplementedError

    def domain(self) -> tuple[float, float, float, float]:
        # 默认无穷大；栅格图会覆写。
        return (-math.inf, -math.inf, math.inf, math.inf)

    def clipped_integral(self, x0: float, y0: float, x1: float, y1: float) -> Integral:
        dx0, dy0, dx1, dy1 = self.domain()
        cx0, cx1 = max(x0, dx0), min(x1, dx1)
        cy0, cy1 = max(y0, dy0), min(y1, dy1)
        if cx1 <= cx0 or cy1 <= cy0:
            # 与来源域不相交：返回严格的零积分，避免 0*inf 产生 NaN 污染求和。
            return Integral(0.0, 0.0, (0.0, 0.0, 0.0))
        return self.integrate(cx0, cy0, cx1, cy1)


class SolidSource(Source):
    """恒定颜色与覆盖。color 为非预乘 sRGB 码值。"""

    def __init__(self, color: tuple[int, int, int], alpha: float = 1.0):
        if not 0.0 <= alpha <= 1.0:
            raise ValueError("覆盖必须在 [0,1]")
        self.color = tuple(int(c) for c in color)
        self.alpha = float(alpha)

    def integrate(self, x0, y0, x1, y1) -> Integral:
        area = max(0.0, x1 - x0) * max(0.0, y1 - y0)
        a = area * self.alpha
        return Integral(area, a, tuple(c * a for c in self.color))


class CheckerSource(Source):
    """无限细棋格：偶数格为 base，奇数格完全透明。

    tile 为每格边长（墙坐标单位，允许小于 1 像素，用于跨缝细棋格验收）。
    相位 (ox,oy) 用于把棋格精确压在指定屏缝上。
    """

    def __init__(self, color: tuple[int, int, int], tile: float,
                 ox: float = 0.0, oy: float = 0.0, alpha: float = 1.0):
        if tile <= 0:
            raise ValueError("棋格边长必须为正")
        if not 0.0 <= alpha <= 1.0:
            raise ValueError("覆盖必须在 [0,1]")
        self.color = tuple(int(c) for c in color)
        self.tile = float(tile)
        self.ox = float(ox)
        self.oy = float(oy)
        self.alpha = float(alpha)

    def _wave_integral(self, lo: float, hi: float, offset: float) -> float:
        # _square_wave_primitive 的自变量以“半格”为单位，故先除以边长。
        return _square_wave_primitive((hi - offset) / self.tile) - \
               _square_wave_primitive((lo - offset) / self.tile)

    def integrate(self, x0, y0, x1, y1) -> Integral:
        w = x1 - x0
        h = y1 - y0
        area = w * h
        if area <= 0:
            return ZERO
        # 真正棋格：floor((x-ox)/t)+floor((y-oy)/t) 为偶时不透明。
        # 令 w_x、w_y 为各自的 0/1 方波，偶奇偶指标
        #   s = w_x*w_y + (1-w_x)(1-w_y)
        #     = 1 - w_x - w_y + 2*w_x*w_y
        # 矩形积分 = W*H - Ix*H - W*Iy + 2*Ix*Iy（O(1)，无取样表）。
        ix = self._wave_integral(x0, x1, self.ox) * self.tile
        iy = self._wave_integral(y0, y1, self.oy) * self.tile
        filled = area - ix * h - w * iy + 2.0 * ix * iy
        a = filled * self.alpha
        return Integral(area, a, tuple(c * a for c in self.color))

def _square_wave_primitive(t: float) -> float:
    """s(t)=1 on [2k,2k+1)、0 on [2k+1,2k+2) 的原函数，F(0)=0。"""
    fl = math.floor(t)
    frac = t - fl
    pairs, rem = divmod(fl, 2)
    # 每个完整周期贡献 1；fl 为奇数时高电平半格已走完，再贡献 1。
    if rem == 0:
        return pairs + frac
    return pairs + 1.0


class GradientSource(Source):
    """大面积低频区：仿射线性颜色、恒定覆盖。"""

    def __init__(self, rgb0: tuple[float, float, float],
                 drgb: tuple[float, float, float], alpha: float = 1.0):
        self.rgb0 = tuple(float(v) for v in rgb0)
        self.drgb = tuple(float(v) for v in drgb)
        self.alpha = float(alpha)

    def integrate(self, x0, y0, x1, y1) -> Integral:
        w = x1 - x0
        h = y1 - y0
        area = w * h
        if area <= 0:
            return ZERO
        mx = (x0 + x1) * 0.5
        my = (y0 + y1) * 0.5
        means = tuple(self.rgb0[c] + self.drgb[c] * mx for c in range(3))
        # 线性场在矩形上的均值等于中心值（y 梯度为 0；保留 y 也不影响）。
        a = area * self.alpha
        return Integral(area, a, tuple(v * a for v in means))


class CompositeSource(Source):
    """背景之上叠一层前景（Source-over），两者均以非预乘码值描述。

    前景自身覆盖为 a_f，背景透出比例 1-a_f：
        a  = a_f + (1-a_f) a_b
        rc = r_f a_f + r_b a_b (1-a_f)
    精确积分需要交叉项 ∫ a_f a_b。工作台支持：
    * 前景为棋格（0/1 方波）、背景为线性/实色：用棋格原函数精确求交叉项；
    * 至少一方恒定覆盖：可直接折减；
    其它任意来源退化为均值独立折减并在结果上标注（仅非验收路径使用）。
    """

    def __init__(self, background: Source, foreground: Source):
        self.bg = background
        self.fg = foreground

    def integrate(self, x0, y0, x1, y1) -> Integral:
        area = max(0.0, x1 - x0) * max(0.0, y1 - y0)
        if area <= 0:
            return ZERO
        if isinstance(self.fg, CheckerSource):
            return self._checker_composite(x0, y0, x1, y1)
        bg = self.bg.clipped_integral(x0, y0, x1, y1)
        fg = self.fg.clipped_integral(x0, y0, x1, y1)
        cross = self._cross_integral(bg, fg, area)
        keep_alpha = bg.alpha - cross
        scale = (keep_alpha / bg.alpha) if bg.alpha > 0 else 0.0
        alpha = fg.alpha + keep_alpha
        premul = tuple(fg.premul[c] + bg.premul[c] * scale for c in range(3))
        return Integral(area, alpha, premul)

    def _cross_integral(self, bg, fg, area) -> float:
        """∫ a_f a_b dA，用于非棋格前景。"""
        if isinstance(self.bg, (SolidSource, GradientSource)) and \
           getattr(self.bg, "alpha", 1.0) in (0.0, 1.0):
            return fg.alpha * getattr(self.bg, "alpha", 1.0)
        if isinstance(self.fg, SolidSource):
            return bg.alpha * self.fg.alpha
        # 通用后备：独立均值乘积（可能不精确，仅非验收路径）。
        return bg.alpha * (fg.alpha / area)

    def _checker_composite(self, x0, y0, x1, y1) -> Integral:
        """棋格前景的 Source-over：按半格边界逐奇偶子矩形精确积分。

        线性/实色背景在任意子矩形上的积分由背景自身精确给出；前景在“偶”
        子矩形上为恒定颜色与覆盖。逐段相加即得严格的覆盖与预乘积分，
        不做任何均值近似。
        """
        checker: CheckerSource = self.fg  # type: ignore[assignment]
        area = (x1 - x0) * (y1 - y0)
        xs = _half_cell_cuts(x0, x1, checker.ox, checker.tile)
        ys = _half_cell_cuts(y0, y1, checker.oy, checker.tile)
        total_a = 0.0
        total_pre = [0.0, 0.0, 0.0]
        for yi in range(len(ys) - 1):
            for xi in range(len(xs) - 1):
                xa, xb = xs[xi], xs[xi + 1]
                ya, yb = ys[yi], ys[yi + 1]
                sub_area = (xb - xa) * (yb - ya)
                bg_part = self.bg.clipped_integral(xa, ya, xb, yb)
                # 子矩形完全落在同一对 1D 半格内，棋格指标为常数。
                ixw = math.floor((xa - checker.ox) / checker.tile)
                iyw = math.floor((ya - checker.oy) / checker.tile)
                filled = 1 if (ixw + iyw) % 2 == 0 else 0
                if filled:
                    af = checker.alpha
                    fg_a = sub_area * af
                    fg_pre = tuple(c * fg_a for c in checker.color)
                    keep = 1.0 - af  # 前景覆盖处背景透出比例
                    total_a += fg_a + bg_part.alpha * keep
                    for c in range(3):
                        total_pre[c] += fg_pre[c] + bg_part.premul[c] * keep
                else:
                    total_a += bg_part.alpha
                    for c in range(3):
                        total_pre[c] += bg_part.premul[c]
        return Integral(area, total_a, tuple(total_pre))


def _half_cell_cuts(lo: float, hi: float, offset: float, tile: float) -> list[float]:
    """返回 [lo,hi] 内全部方波半格切点（含端点），单调。"""
    if hi <= lo:
        return [lo, lo]
    start = math.floor((lo - offset) / tile)
    end = math.ceil((hi - offset) / tile)
    cuts = [lo]
    for k in range(start, end + 1):
        p = offset + k * tile
        if lo < p < hi:
            cuts.append(p)
    cuts.append(hi)
    return cuts


class RasterSource(Source):
    """内存栅格来源（RGBA，非预乘），像素方格内常数。

    整数对齐足迹直接逐格求和；亚像素足迹按行累计部分格，不构建随整墙
    高度增长的积分表（额外工作内存与单行宽度同阶）。
    """

    def __init__(self, width: int, height: int, rgba: bytes | bytearray,
            periodic_x: bool = False):
        if width <= 0 or height <= 0:
            raise ValueError("栅格尺寸必须为正")
        if len(rgba) != width * height * 4:
            raise ValueError("RGBA 缓冲长度与尺寸不符")
        self.width = int(width)
        self.height = int(height)
        self.data = bytes(rgba)
        self.periodic_x = bool(periodic_x)

    def domain(self):
        return 0.0, 0.0, float(self.width), float(self.height)

    def _cell(self, ix: int, iy: int) -> tuple[float, tuple[float, float, float]]:
        if self.periodic_x:
            ix %= self.width
        if not (0 <= ix < self.width and 0 <= iy < self.height):
            return 0.0, (0.0, 0.0, 0.0)
        k = (iy * self.width + ix) * 4
        r, g, b, a = self.data[k:k + 4]
        af = a / 255.0
        return af, (r * af, g * af, b * af)

    def integrate(self, x0, y0, x1, y1) -> Integral:
        w = x1 - x0
        h = y1 - y0
        area = w * h
        if area <= 0:
            return ZERO
        ix0, iy0 = int(math.floor(x0)), int(math.floor(y0))
        ix1, iy1 = int(math.ceil(x1)), int(math.ceil(y1))
        alpha = 0.0
        premul = [0.0, 0.0, 0.0]
        if ix0 == x0 and iy0 == y0 and ix1 == x1 and iy1 == y1:
            # 整数对齐：逐格面积 1，无额外取样表。
            for iy in range(iy0, iy1):
                base = iy * self.width
                for ix in range(ix0, ix1):
                    a, p = self._cell(ix, iy)
                    alpha += a
                    for c in range(3):
                        premul[c] += p[c]
            return Integral(area, alpha, tuple(premul))
        # 亚像素：逐行逐格乘实际覆盖面积，工作内存 O(1)。
        for iy in range(iy0, iy1):
            cy0 = max(y0, float(iy))
            cy1 = min(y1, float(iy + 1))
            row_h = cy1 - cy0
            if row_h <= 0:
                continue
            for ix in range(ix0, ix1):
                cx0 = max(x0, float(ix))
                cx1 = min(x1, float(ix + 1))
                cell_w = cx1 - cx0
                if cell_w <= 0:
                    continue
                weight = row_h * cell_w
                a, p = self._cell(ix, iy)
                alpha += a * weight
                for c in range(3):
                    premul[c] += p[c] * weight
        return Integral(area, alpha, tuple(premul))


def supersampled_reference(source: Source, x0: int, y0: int, width: int,
                           height: int, sub: int = 8) -> list[list[tuple]]:
    """高密度积分参考：每屏像素 sub×sub 个微元，输出覆盖均值与预乘均值。

    用于交叉核对主路径；sub 越大越接近连续积分。返回行优先矩阵，元素为
    (coverage, (pr, pg, pb))。每个微元面积为 step²=1/N；微元积分之和是
    像素总面积（=1）上的积分，因此面积平均即直接取该和。
    """
    out: list[list[tuple]] = []
    step = 1.0 / sub
    for y in range(y0, y0 + height):
        row = []
        for x in range(x0, x0 + width):
            alpha = 0.0
            premul = [0.0, 0.0, 0.0]
            for jy in range(sub):
                for jx in range(sub):
                    sx0 = x + jx * step
                    sy0 = y + jy * step
                    part = source.clipped_integral(sx0, sy0,
                                                   sx0 + step, sy0 + step)
                    alpha += part.alpha
                    for c in range(3):
                        premul[c] += part.premul[c]
            # part.alpha 已含微元面积 step²；像素面积为 1，
            # 平均覆盖 = Σ part.alpha / 1 = Σ part.alpha。
            row.append((alpha, tuple(premul)))
        out.append(row)
    return out
