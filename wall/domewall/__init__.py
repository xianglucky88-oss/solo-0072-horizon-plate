"""穹顶拼墙取样与选档系统。"""
from .codec import CoverageSample, composite_over_black, round_code
from .geometry import Panel, Seam, Tier, Wall
from .sampling import FloatTile, Tile, native_reference_tile, sample_panel
from .selection import Assignment, Planner, SelectionResult
from .sources import (CheckerSource, CompositeSource, GradientSource,
                      RasterSource, SolidSource, supersampled_reference)

__all__ = [
    "CoverageSample", "composite_over_black", "round_code",
    "Panel", "Seam", "Tier", "Wall",
    "FloatTile", "Tile", "native_reference_tile", "sample_panel",
    "Assignment", "Planner", "SelectionResult",
    "CheckerSource", "CompositeSource", "GradientSource", "RasterSource",
    "SolidSource", "supersampled_reference",
]
