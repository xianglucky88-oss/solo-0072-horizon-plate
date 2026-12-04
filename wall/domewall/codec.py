"""码值与预乘颜色约定。"""
from __future__ import annotations

from dataclasses import dataclass

RGBA = tuple[int, int, int, int]
PREMULTIPLIED = "premultiplied"
STRAIGHT = "straight"
COLOR_MODES = (PREMULTIPLIED, STRAIGHT)


def round_code(value: float) -> int:
    """非负码值四舍五入（半值向上），钳到 0..255。"""
    if value <= 0.0:
        return 0
    if value >= 255.0:
        return 255
    return int(value + 0.5)


@dataclass(frozen=True)
class CoverageSample:
    """一个输入像素足迹上的连续积分结果（码值空间）。

    area                 足迹面积（墙坐标单位）
    coverage             平均覆盖 a∈[0,1]
    premul               平均预乘颜色 R*a、G*a、B*a，单位码值
    """

    area: float
    coverage: float
    premul: tuple[float, float, float]

    def encode(self, mode: str) -> RGBA:
        if mode not in COLOR_MODES:
            raise ValueError(f"未知颜色模式 {mode}")
        alpha = round_code(self.coverage * 255.0)
        if self.coverage <= 0.0:
            # 全透明：RGB 必须归零，透明来源的彩边不得染入。
            return 0, 0, 0, 0
        if mode == PREMULTIPLIED:
            rgb = tuple(round_code(v) for v in self.premul)
        else:
            rgb = tuple(round_code(v / self.coverage) for v in self.premul)
        return rgb[0], rgb[1], rgb[2], alpha


def composite_over_black(pixel: RGBA, mode: str) -> tuple[int, int, int]:
    """工作台复看时按预乘规则合成到黑底。"""
    r, g, b, a = pixel
    if mode == PREMULTIPLIED:
        return r, g, b
    if mode == STRAIGHT:
        f = a / 255.0
        return round_code(r * f), round_code(g * f), round_code(b * f)
    raise ValueError(f"未知颜色模式 {mode}")
