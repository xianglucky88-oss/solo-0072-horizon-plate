"""工作台复看：严格按各屏实际的最近邻等倍放大重建拼墙。

另外导出一份自包含 HTML：每块面板用其真实输入片，由浏览器以
image-rendering: pixelated 放大到屏上矩形，位置即面板实际位置。
"""
from __future__ import annotations

import html
import json
import os

from .codec import composite_over_black
from .geometry import Wall
from .png import ProgressivePNGWriter, write_tile_png
from .sampling import Tile


def render_wall_png(path: str, wall: Wall, tiles: dict[str, Tile],
                    background: tuple[int, int, int] = (0, 0, 0)) -> None:
    """逐行渲染拼墙预览，不缓存整墙 RGBA。"""
    # 先建立每一行会命中哪些面板（面板数通常很少，列表即足够）。
    with ProgressivePNGWriter(path, wall.width, wall.height,
                              text={"domewall": "workbench-preview"}) as png:
        for y in range(wall.height):
            row = bytearray()
            for x in range(wall.width):
                pixel = None
                for panel in wall.panels:
                    if panel.x <= x < panel.x + panel.width and \
                       panel.y <= y < panel.y + panel.height:
                        tile = tiles[panel.panel_id]
                        pixel = tile.screen_pixel(x - panel.x, y - panel.y)
                        break
                if pixel is None:
                    row.extend(bytes(background))
                    row.append(255)
                    continue
                r, g, b = composite_over_black(pixel, tile.mode)
                a = pixel[3]
                # 在指定底色上做 source-over，得到肉眼复看效果。
                f = a / 255.0
                rr = round(r * f + background[0] * (1 - f))
                gg = round(g * f + background[1] * (1 - f))
                bb = round(b * f + background[2] * (1 - f))
                row.extend((min(255, rr), min(255, gg), min(255, bb), 255))
            png.write_row(row)


def export_workspace(out_dir: str, wall: Wall, tiles: dict[str, Tile],
                     manifest: dict) -> dict[str, str]:
    """写出各面板真实输入片、拼墙预览与 HTML 工作台。"""
    os.makedirs(out_dir, exist_ok=True)
    paths: dict[str, str] = {}
    tile_records = []
    for panel in wall.panels:
        tile = tiles[panel.panel_id]
        name = f"tile-{panel.panel_id}.png"
        path = os.path.join(out_dir, name)
        write_tile_png(path, tile.rgba, tile.width, tile.height,
                       text={"panel-id": panel.panel_id,
                             "tier": tile.tier_name,
                             "scale": str(tile.scale),
                             "color-mode": tile.mode,
                             "screen-rect":
                                 f"{panel.x},{panel.y},{panel.width},{panel.height}"})
        paths[panel.panel_id] = path
        tile_records.append({
            "panel_id": panel.panel_id, "src": name,
            "input_width": tile.width, "input_height": tile.height,
            "scale": tile.scale, "screen_x": panel.x, "screen_y": panel.y,
            "screen_width": panel.width, "screen_height": panel.height,
        })
    preview = os.path.join(out_dir, "wall-preview.png")
    render_wall_png(preview, wall, tiles)
    paths["__preview__"] = preview

    doc = _html_document(wall, tile_records, manifest)
    html_path = os.path.join(out_dir, "workbench.html")
    with open(html_path, "w", encoding="utf-8") as fh:
        fh.write(doc)
    paths["__html__"] = html_path
    with open(os.path.join(out_dir, "manifest.json"), "w", encoding="utf-8") as fh:
        fh.write(json.dumps(manifest, ensure_ascii=False, indent=2))
    return paths


def _html_document(wall: Wall, tiles: list[dict], manifest: dict) -> str:
    boxes = []
    for t in tiles:
        style = (
            f"left:{t['screen_x']}px;top:{t['screen_y']}px;"
            f"width:{t['screen_width']}px;height:{t['screen_height']}px;"
        )
        boxes.append(
            f'<img class="tile" src="{html.escape(t["src"])}" '
            f'style="{style}" alt="{html.escape(t["panel_id"])}" '
            f'data-panel="{html.escape(t["panel_id"])}">')
    seams = []
    for seam in wall.seams:
        (ax, ay), (bx, by) = seam.a_xy, seam.b_xy
        if seam.horizontal:
            x, y = ax + 1, ay
            seams.append(f'<div class="seam v" style="left:{x}px;top:{y}px;'
                         f'height:1px"></div>')
        else:
            x, y = ax, ay + 1
            seams.append(f'<div class="seam h" style="left:{x}px;top:{y}px;'
                         f'width:1px"></div>')
    return f"""<!doctype html>
<html lang="zh-CN"><meta charset="utf-8">
<title>穹顶拼墙工作台</title>
<style>
 body {{ background:#101318; color:#d8dee9; font:13px/1.5 sans-serif; margin:24px; }}
 .wall {{ position:relative; width:{wall.width}px; height:{wall.height}px;
   outline:1px solid #3a4150; image-rendering:pixelated; }}
 .tile {{ position:absolute; image-rendering:pixelated;
   image-rendering:crisp-edges; display:block; }}
 .seam {{ position:absolute; background:#ff4d6d; opacity:.85; z-index:2; }}
 pre {{ background:#0b0e13; padding:12px; overflow:auto; max-width:960px; }}
</style>
<h1>穹顶拼墙复看</h1>
<p>面板片为真实输入，按屏上矩形以最近邻等倍放大；红线为验收屏缝。</p>
<div class="wall">{''.join(boxes)}{''.join(seams)}</div>
<h2>档位与配额</h2><pre>{html.escape(json.dumps(manifest, ensure_ascii=False, indent=2))}</pre>
</html>"""
