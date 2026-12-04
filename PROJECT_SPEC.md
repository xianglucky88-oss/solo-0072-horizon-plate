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
| 档案解释与共同曝光成片 | 枚举版本×停扫记录整轮解释，按编号确认区求相容集，输出共识曝光与四类透明判定 | 无相容解释时指出矛盾并回退上次批准成片 | `node tools/archive-check.js` |
| 点查与试验排除 | 标出参与纹素/越过边/阻挡记录，搜索可照常取色解释，临时排除单记录看结论变化 | 试验不得改动已批准预览与 PNG，重新批准须经正式确认 | `node tools/pointcheck.js A` |

可运行 `node tools/preview-check.js` 一次检查上表全部操作（含档案 13 项）。数据合同和显示限制见 `README.md`。
