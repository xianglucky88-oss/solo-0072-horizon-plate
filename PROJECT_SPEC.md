# 穹顶取景台产品规格

从 2:1 等距柱状照片按两处地平线标记校平，或从六张同尺寸方形环境贴图按朝向线索还原六面，生成固定视角透视切图与带方位的像素对应。

浏览器入口为 `web/app.js`，负责绑定交互和更新结果。`projection/` 按各自业务职责组织计算模块。`server/` 只提供构建后的静态文件。`tools/build.js` 将可发布文件写入 `dist/`。用户导入的数据由浏览器处理。

## 工作流

| 操作 | 结果 | 边界行为 | 单独执行的流程检查 |
| --- | --- | --- | --- |
| 校平全景 | 从两个有效标记建立正向的球面基准 | 近重合或近反向的标记无法定平面 | `node tools/preview-check.js level` |
| 生成透视切图 | 为每个目标像素得出球面方向并选取颜色 | 超范围输出规格无法建立计划 | `node tools/preview-check.js reproject` |
| 对连续纹素采样 | 经度周期索引后以透明度参与插值 | 把接缝钳住会丢掉另一侧纹素 | `node tools/preview-check.js seam` |
| 找出目标像素来源 | 用和实际成像一致的射线推算源行列与角度 | 不使用取景基准会得到错误坐标 | `node tools/preview-check.js probe` |
| 冻结取景记录 | 输出当次画幅、标定点与采样方案 | 缺少任一取景条件会丢失复算依据 | `node tools/preview-check.js export` |
| 确定六面朝向 | 由前面朝上方向、显式指定与相接线索解出唯一朝向 | 镜像关系、矛盾线索、多个可能朝向都需补正 | `node tools/preview-check.js cube-orient` |
| 对六面连续采样 | 跨面时连续使用相邻面纹素参与插值 | 公共边角按前后左右上下选面，角上结果确定 | `node tools/preview-check.js cube-seam` |
| 找出六面像素来源 | 指出取色来自哪张未旋转原图及其原像素坐标 | 视线落在公共边或角上时按固定顺序选面 | `node tools/preview-check.js cube-probe` |
| 冻结六面取景记录 | 记录区分源图类型与各面最终采用的朝向 | 缺少任一面的朝向会丢失复算依据 | `node tools/preview-check.js cube-export` |

可运行 `node tools/preview-check.js` 一次检查上表全部操作。数据合同和显示限制见 `README.md`。
