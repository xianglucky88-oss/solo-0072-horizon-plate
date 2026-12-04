#!/usr/bin/env python3
"""穹顶拼墙命令行：取样、选档、指定档复核、工作台与旧整图取景。

以 `python3 -I wall/scripts/domewall_cli.py ...` 运行；路径均显式传入。
"""
from __future__ import annotations

import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from domewall.geometry import Panel, Seam, Tier, Wall  # noqa: E402
from domewall.legacy import FullFramePlan, render_full_frame  # noqa: E402
from domewall.png import read_png  # noqa: E402
from domewall.scenarios import (color_line_trap_source, dome_source,  # noqa: E402
                                low_frequency_source, two_panel_wall)
from domewall.seams import check_seams_for_panel  # noqa: E402
from domewall.selection import Planner  # noqa: E402
from domewall.sources import RasterSource  # noqa: E402
from domewall.workbench import export_workspace  # noqa: E402


def build_wall(spec: dict) -> Wall:
    panels = []
    for p in spec["panels"]:
        tiers = tuple(Tier(t["name"], int(t["scale"])) for t in p["tiers"])
        panels.append(Panel(p["id"], int(p["x"]), int(p["y"]),
                            int(p["width"]), int(p["height"]), tiers,
                            int(p.get("preference", 0))))
    seam_tol = spec.get("seam_tolerance", 0)
    wall = Wall.build(panels, seam_tolerance=seam_tol,
                      gap=int(spec.get("gap", 0)))
    if "seams" in spec:  # 显式屏缝容差覆盖自动发现结果
        by_pair = {(s["a_panel"], tuple(s["a_xy"]),
                    s["b_panel"], tuple(s["b_xy"])): int(s["tolerance"])
                   for s in spec["seams"]}
        new_seams = []
        for seam in wall.seams:
            key = (seam.a_panel, seam.a_xy, seam.b_panel, seam.b_xy)
            tol = by_pair.get(key, seam.tolerance)
            new_seams.append(Seam(seam.seam_id, seam.a_panel, seam.a_xy,
                                  seam.b_panel, seam.b_xy, tol,
                                  seam.horizontal))
        wall = Wall(wall.panels, tuple(new_seams), wall.width, wall.height)
    return wall


def build_source(spec: dict):
    kind = spec["kind"]
    if kind == "dome":
        return dome_source(int(spec["width"]), int(spec["height"]),
                           spec.get("seam_x"), float(spec.get("tile", 0.5)))
    if kind == "gradient":
        return low_frequency_source()
    if kind == "trap":
        return color_line_trap_source(int(spec.get("seam_x", 8)))
    if kind == "raster":
        image = read_png(spec["path"])
        return RasterSource(image.width, image.height, image.rgba,
                            periodic_x=bool(spec.get("periodic_x", False)))
    raise ValueError(f"未知来源类型 {kind}")


def manifest_from(result, wall, config):
    if result.assignment is None:
        tiers = {}
    else:
        tiers = dict(result.assignment.tiers)
    return {
        "ok": result.ok,
        "reason": result.reason,
        "tiers": tiers,
        "sent_pixels": result.sent_pixels,
        "pixel_quota": result.pixel_quota,
        "limited_seams": result.limited_seam_ids(),
        "blocked_seam_count": len(result.blocked_seams),
        "integral_tolerance": config.get("integral_tolerance", 2),
        "color_mode": config.get("color_mode", "premultiplied"),
        "panels": [
            {"id": p.panel_id, "rect": [p.x, p.y, p.width, p.height],
             "tiers": [t.name for t in p.tiers]}
            for p in wall.panels
        ],
    }


def cmd_plan(args) -> int:
    with open(args.config, encoding="utf-8") as fh:
        config = json.load(fh)
    wall = build_wall(config["wall"])
    source = build_source(config["source"])
    planner = Planner(
        source, wall,
        pixel_quota=config.get("pixel_quota"),
        integral_tolerance=int(config.get("integral_tolerance", 2)),
        color_mode=config.get("color_mode", "premultiplied"),
        key_regions=[tuple(r) for r in config.get("key_regions", [])],
        channels=tuple(config.get("channels", [0, 1, 2, 3])))
    result = planner.choose()
    os.makedirs(args.out, exist_ok=True)
    formal_dir = os.path.join(args.out, "formal")
    manifest = manifest_from(result, wall, config)
    if not result.ok:
        # 配额内无解：不覆盖上次正式片，仅写诊断。
        diag = {
            "limited_seams": result.limited_seam_ids(),
            "violations": [v.__dict__ for v in result.blocked_seams][:200],
            "reason": result.reason,
        }
        with open(os.path.join(args.out, "blocked.json"), "w",
                  encoding="utf-8") as fh:
            json.dump(diag, fh, ensure_ascii=False, indent=2)
        print(json.dumps(manifest, ensure_ascii=False, indent=2))
        print(f"无合规解；正式片保持在 {formal_dir}（若存在）", file=sys.stderr)
        return 2
    paths = export_workspace(formal_dir, wall, result.tiles, manifest)
    with open(os.path.join(args.out, "selection.json"), "w",
              encoding="utf-8") as fh:
        json.dump({"manifest": manifest,
                   "reports": [_report_brief(r) for r in result.reports]},
                  fh, ensure_ascii=False, indent=2)
    print(json.dumps(manifest, ensure_ascii=False, indent=2))
    print("正式面板片：", json.dumps(paths, ensure_ascii=False))
    return 0


def cmd_assign(args) -> int:
    with open(args.config, encoding="utf-8") as fh:
        config = json.load(fh)
    wall = build_wall(config["wall"])
    source = build_source(config["source"])
    planner = Planner(
        source, wall, pixel_quota=config.get("pixel_quota"),
        integral_tolerance=int(config.get("integral_tolerance", 2)),
        color_mode=config.get("color_mode", "premultiplied"),
        key_regions=[tuple(r) for r in config.get("key_regions", [])],
        channels=tuple(config.get("channels", [0, 1, 2, 3])))
    wanted = json.loads(args.tiers)
    result = planner.reassign(wanted)
    os.makedirs(args.out, exist_ok=True)
    if not result.ok:
        diag = {"limited_seams": result.limited_seam_ids(),
                "violations": [v.__dict__ for v in result.blocked_seams],
                "reason": result.reason}
        with open(os.path.join(args.out, "reassign-blocked.json"), "w",
                  encoding="utf-8") as fh:
            json.dump(diag, fh, ensure_ascii=False, indent=2)
        print(json.dumps(diag, ensure_ascii=False, indent=2))
        return 2
    manifest = manifest_from(result, wall, config)
    paths = export_workspace(os.path.join(args.out, "formal"), wall,
                             result.tiles, manifest)
    print(json.dumps(manifest, ensure_ascii=False, indent=2))
    print(paths)
    return 0


def cmd_legacy(args) -> int:
    image = read_png(args.input)
    source = RasterSource(image.width, image.height, image.rgba,
                          periodic_x=args.periodic_x)
    plan = FullFramePlan(args.width, args.height, args.sampling)
    render_full_frame(source, plan, args.out)
    print(args.out)
    return 0


def _report_brief(report):
    return {
        "tiers": report.assignment.tiers,
        "sent_pixels": report.sent_pixels,
        "compliant": report.compliant,
        "integral_ok": report.integral_ok,
        "key_error": report.key_error,
        "seam_violations": len(report.seam_violations),
    }


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="穹顶拼墙取样与选档")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("plan", help="按配额与偏好选档并导出正式面板片")
    p.add_argument("--config", required=True)
    p.add_argument("--out", required=True)
    p.set_defaults(func=cmd_plan)

    p = sub.add_parser("assign", help="切换指定档位并重新核对整条屏缝")
    p.add_argument("--config", required=True)
    p.add_argument("--tiers", required=True, help='{"L":"s2",...} JSON')
    p.add_argument("--out", required=True)
    p.set_defaults(func=cmd_assign)

    p = sub.add_parser("legacy", help="旧整图取景（nearest/bilinear）")
    p.add_argument("--input", required=True)
    p.add_argument("--width", type=int, required=True)
    p.add_argument("--height", type=int, required=True)
    p.add_argument("--sampling", choices=("nearest", "bilinear"),
                   default="bilinear")
    p.add_argument("--periodic-x", action="store_true")
    p.add_argument("--out", required=True)
    p.set_defaults(func=cmd_legacy)

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
