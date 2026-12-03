# 穹顶取景台产品规格

从 2:1 等距柱状照片按两处地平线标记校平，生成固定视角透视切图与带方位的像素对应。

浏览器入口为 `web/app.js`，负责绑定交互和更新结果。`projection/` 按各自业务职责组织计算模块。`server/` 只提供构建后的静态文件。`tools/build.js` 将可发布文件写入 `dist/`。用户导入的数据由浏览器处理。

## 工作流

| 操作 | 结果 | 边界行为 | 单独执行的流程检查 |
| --- | --- | --- | --- |
| 校平全景 | 从两个有效标记建立正向的球面基准 | 近重合或近反向的标记无法定平面 | `node tools/preview-check.js level` |
| 生成透视切图 | 为每个目标像素得出球面方向并选取颜色 | 超范围输出规格无法建立计划 | `node tools/preview-check.js reproject` |
| 对连续纹素采样 | 经度周期索引后以透明度参与插值 | 把接缝钳住会丢掉另一侧纹素 | `node tools/preview-check.js seam` |
| 找出目标像素来源 | 用和实际成像一致的射线推算源行列与角度 | 不使用取景基准会得到错误坐标 | `node tools/preview-check.js probe` |
| 冻结取景记录 | 输出当次画幅、标定点与采样方案 | 缺少任一取景条件会丢失复算依据 | `node tools/preview-check.js export` |

可运行 `node tools/preview-check.js` 一次检查上表全部操作。数据合同和显示限制见 `README.md`。

## 竖版重排

`projection/portrait/` 把已批准横图重排成固定尺寸竖版。旧成片像素先由旧 rectilinear 取景解释为真实视线（`geometry.js`），多边形保护区在射线空间逐边采样，天然跨过等距柱状图的 ±180° 经缝。每张工艺单给出不对称透明留边和允许垂直视场范围，`solver.js` 在该范围内以零滚转（保持水平）相机搜索，使两个保护区完整落入照片并满足各自的照片内最小边距。

选择规则按字典序：主视觉点离整张竖版目标像素最近 → 垂直视场与旧版最接近 → 光轴转动最小，仍并列按工艺单顺序。最广视场下对全部朝向穷举，用来确证某张工艺单“即使放开变焦也不能保齐”，并按各区独立最优边距指出结构性限制区域。`render.js` 让留边像素全透明且点查只回 `margin`、不回查源图；内容区的预览、点查与 PNG 共用 `reconstruct` 出的同一照片位置。`record.js` 的 version 2 记录可重开本次调整，内嵌与 v1 同构的 `legacy` 块以独立恢复批准横图及其取样方式，旧 v1 记录照常打开。

| 操作 | 结果 | 边界行为 | 单独执行的流程检查 |
| --- | --- | --- | --- |
| 竖版求解 | 各工艺单可行性、选定方案与四级排序量 | 最广视场仍无解则判定不可行并指出限制区 | `node tools/portrait-check.js solve` |
| 跨缝保护 | 斜向贴边多边形在射线空间跨经缝约束 | 经度周期索引，钳住接缝会丢另一侧纹素 | `node tools/portrait-check.js seam` |
| 竖版渲染 | 透明留边 + 中间照片全景内容的 PNG/预览 | 留边 alpha 为 0，照片外不采样源图 | `node tools/portrait-check.js render` |
| 成品点查 | 留边报 margin、内容区报源行列与经纬度 | 留边不回查源图，三处成像位置一致 | `node tools/portrait-check.js probe` |
| 交接记录 | 可重开竖版、可独立恢复横图的版本化记录 | 旧 v1 记录仍被识别 | `node tools/portrait-check.js record` |

`node tools/portrait-check.js` 一次执行全部竖版检查。
