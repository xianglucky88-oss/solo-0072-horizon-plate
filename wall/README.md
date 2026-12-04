# 穹顶拼墙取样与选档系统（`domewall`）

把同一张穹顶取景铺到多块拼成矩形的显示面板上。面板的屏上矩形固定，各档
输入由设备用最近邻等倍放大到屏上矩形；系统按面板实际位置和每个输入像素
在整张成片里的覆盖面积取样，**不允许任何面板重新取景**。

## 设计约束如何落实

| 馆方要求 | 实现位置与做法 |
| --- | --- |
| 同一取景、按实际位置取样 | `geometry.py` 用墙坐标固定屏上矩形；输入像素足迹为 `[px+s·j, px+s·(j+1))×…`，所有面板共享同一来源坐标 |
| 覆盖面积加权、全透明 RGB 归零、不染边 | `sources.py` 做连续面积积分；`codec.CoverageSample.encode` 在覆盖为 0 时强制 `(0,0,0,0)`；预乘与直通两种模式都核算 |
| 实际发送图 vs 高密度积分参考每通道 ≤2 码值 | `verification.py` 用**独立**的 sub×sub 微元数值积分路径生成参考，与生产取样路径不同实现，避免恒等比较；`Planner(integral_tolerance=2)` 据此验收 |
| 屏缝通道差与原生参考比较、带容差 | `seams.py` 逐缝比较有符号通道差 `a-b`；`geometry.Wall` 自动发现相邻像素缝并支持逐缝容差 |
| 切换档位后整条屏缝重算 | `Planner.reassign` 对每条相连屏缝整条重算（无状态逐缝检查） |
| 像素总数配额 | `Assignment.sent_pixels` 与 `Planner(pixel_quota=…)` 先过滤超配额组合 |
| 先重点区误差最小，再按发送数、偏好排序 | `Planner._rank`：`(重点区误差和, 发送像素数, 偏好, 字典序)` |
| 配额内无解：指出受限屏缝、保留上次正式片 | `choose()` 返回 `blocked_seams` 与 `limited_seam_ids`；CLI 只写诊断，不覆盖 `formal/` |
| 高图按行处理，额外内存不随整墙高度保存全图取样表 | `sampling.sample_float_tile` 逐行累加单面板输入行；`RasterSource` 无积分表；PNG 逐行喂压缩器 |
| 工作台按各屏实际放大方式复看 | `workbench.py` 导出真实输入片 + 自包含 HTML（`image-rendering: pixelated`，按屏上矩形定位）+ 拼墙预览 PNG |
| 旧整图取景照常可用 | `legacy.py` 保留 nearest / 透明度参与的 bilinear，经度周期索引 |

## 颜色与覆盖

* `premultiplied`：输出 RGB 即平均预乘颜色 `R·a`，透明处为 0。
* `straight`：输出 RGB 为非预乘颜色 `(∫Ra)/(∫a)`，alpha 为平均覆盖码值。
* 两种模式在黑底上的合成结果一致（`codec.composite_over_black`）。

## 命令行

```sh
# 选档并导出正式面板片、预览与工作台
python3 -I scripts/domewall_cli.py plan   --config work/dome-config.json --out work/run-dome
# 切换指定档位（相连整条屏缝重新核对）
python3 -I scripts/domewall_cli.py assign --config work/dome-config.json \
        --tiers '{"L":"native","R":"half"}' --out work/run-assign
# 旧整图取景
python3 -I scripts/domewall_cli.py legacy --input src.png --width 1024 \
        --height 512 --sampling bilinear --periodic-x --out frame.png
```

配置 JSON 描述面板矩形、各档 `scale`、配额、逐缝容差、重点区与来源类型
（`dome` 近天顶跨经缝细棋格、`gradient` 低频区、`trap` 彩线陷阱、`raster` 外部 PNG）。

## 验收测试

```sh
python3 -I -m unittest discover -s tests -v
```

覆盖：透明不染边、预乘/直通一致、独立高密度参考 ±2 码值、参考能抓到人为
偏置、细棋格跨缝彩线陷阱（单屏可用但拼缝超差）、容差放宽、配额无解与
正式片保留、逐行内存约束、PNG 往返、旧整图取景。

## 模块

```
domewall/
  geometry.py     面板/档位/屏缝几何与自动发现
  codec.py        码值取整、覆盖样本编码、黑底合成
  sources.py      可精确积分来源（实色/棋格/渐变/复合/栅格）与微元参考
  sampling.py     按面积取样的真实输入片（流式按行）
  verification.py 独立高密度积分参考与 ±2 码值偏差
  seams.py        屏缝通道差验收
  selection.py    配额、组合枚举、重点区排序、指定档重算、无解诊断
  workbench.py    拼墙预览 PNG 与 HTML 工作台
  png.py          零依赖逐行 PNG 写入/读取
  legacy.py       旧整图取景（nearest/bilinear，经度周期）
  scenarios.py    穹顶/低频/彩线陷阱验收来源
```
