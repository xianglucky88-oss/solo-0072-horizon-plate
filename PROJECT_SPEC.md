# 穹顶取景台产品规格

从 2:1 等距柱状照片按两处地平线标记校平，生成固定视角透视切图与带方位的像素对应。

浏览器入口为 `web/app.js`，负责绑定交互和更新结果。`projection/` 按各自业务职责组织计算模块。`server/` 只提供构建后的静态文件。`tools/build.js` 将可发布文件写入 `dist/`。用户导入的数据由浏览器处理。

## 工作流

| 操作 | 结果 | 边界行为 | 单独执行的流程检查 |
| --- | --- | --- | --- |
| 校平全景 | 从两个有效标记建立正向的球面基准 | 近重合或近反向的标记无法定平面 | `node tools/preview-check.js level` |
| 多证据共识校平 | 累加地平点与带上下标记的竖直参照，按容差/舍弃上限求最大支持集合，唯一且可靠才应用 | 并列集合、近重合、仅剩上下相反方向、散布超可靠角差或舍弃超上限时保留前次可信校平并列出待补证据 | `node tools/evidence-check.js` |
| 应用判定并保持中心 | 以当前照片中心的原图位置为目标只重算水平朝向 | 目标超出取景角度表达范围时提示用户先选中心 | `node tools/evidence-check.js centerPreservationAndRangePrompt` |
| 生成透视切图 | 为每个目标像素得出球面方向并选取颜色 | 超范围输出规格无法建立计划 | `node tools/preview-check.js reproject` |
| 对连续纹素采样 | 经度周期索引后以透明度参与插值 | 把接缝钳住会丢掉另一侧纹素 | `node tools/preview-check.js seam` |
| 找出目标像素来源 | 用和实际成像一致的射线推算源行列与角度 | 不使用取景基准会得到错误坐标 | `node tools/preview-check.js probe` |
| 冻结取景记录 | 输出当次画幅、标定点、证据批次、策略与判定、采样方案 | 缺少任一取景条件会丢失复算依据 | `node tools/preview-check.js export` |

可运行 `node tools/preview-check.js` 一次检查上表原有全部操作（含 `consensus` 共识冒烟）；`node tools/evidence-check.js` 覆盖多证据校平的 12 个验收场景。数据合同和显示限制见 `README.md`。
