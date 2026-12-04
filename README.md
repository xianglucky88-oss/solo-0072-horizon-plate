# 穹顶取景台

从一张等距柱状全景取透视图。可选择两个地平线点校平，改变方位、俯仰和横向视角，点击成品像素查看源图坐标和经纬度。

## 运行

需要 Node.js 20 或更高版本以及支持 ES Modules 的浏览器。项目可以在 Linux 上构建，应用使用浏览器本地计算。包无第三方依赖，构建无需从外网下载软件包。

```sh
npm run build
npm start
```

打开 `http://127.0.0.1:8072`。环境变量 `PORT` 和 `HOST` 可指定监听端口和地址。初次打开即可使用内置示例。

## 输入和使用

导入 18 MB 内的 PNG、JPEG 或 WebP。输入宽高比为 2:1，宽度 32–4096 像素。前往源图标记相互分开的地平线点。没有形成有效标定时可使用原朝向。

目标宽和高各为 32–1000 像素，总面积最多 600,000 像素。可选最近点或双线性采样，方位跨越接缝时纹素经度循环。出图为 PNG，另可下载包含画幅、采样、地平线标记和源图尺寸的 JSON 记录。

## 展品覆盖规划（最少机位套图）

在已校平全景上，从一批合法机位中挑尽量少的成片覆盖所有指定展品。纯计算模块在 `projection/`，Node 侧命令与 PNG 编解码在 `tools/cover/`，仍无第三方依赖。

### 覆盖判定规则

- 展品以带球面边界的区块给出（`lon0/lon1/lat0/lat1`，度数）。`lon1<lon0` 表示跨越 ±180° 经缝，区块沿展开轴连续采样，不会被接缝切成两半。
- 一件展品只有在**整个区块位于同一张投影内部**时才算覆盖：区块的边、角与内部采样点全部落在机位成像半球内，并满足四边像素留量 `margin` 与最小投影尺寸 `minProjectionPx`（投影外接矩形宽、高的较小者）。两个机位各看半件不算。
- 判定同时记录 `centerInFrame`，因此“中心在画内但一角越界”的候选项会被明确标记为不覆盖。

### 任务配置 `job.json`

```json
{
  "source": {"path": "panorama.png"},
  "anchors": null,
  "sampling": "bilinear",
  "margin": {"top": 6, "right": 6, "bottom": 6, "left": 6},
  "minProjectionPx": 24,
  "subdivisions": 64,
  "budget": 4,
  "exhibits": [{"id": "E1", "lon0": 340, "lon1": 20, "lat0": -12, "lat1": 12}],
  "cameras": [{"id": "C1", "yaw": 0, "pitch": 0, "fov": 90, "width": 320, "height": 240}]
}
```

`cameras` 的数组顺序即馆方给定的机位优先顺序；`anchors` 为两个归一化地平线点或 `null`（原朝向）；`budget` 可省略。

### 命令

```sh
node tools/cover/example-generator.js              # 生成 examples/ 下的示例全景与任务
node tools/cover/cli.js solve examples/job.json out/   # 求最少机位，输出成片与清单
node tools/cover/cli.js sign out/cover-manifest.json C1 C3   # 签出批准的机位组
node tools/cover/cli.js recut out/cover-manifest.json recut/ # 按冻结参考复切
```

- `solve` 用分支定界精确求最少机位数；并列的最小套数按输入机位优先顺序取字典序最小解。超预算或无解时退出码为 `2`，并报告仍需多少张、预算内未覆盖展品，以及在当前机位限制下无处覆盖的展品。
- 清单 `cover-manifest.json`（schema `cover-set-manifest/v1`）冻结源图尺寸与 SHA-256、校平锚点、采样方式、每件展品的覆盖回查链（入选机位与全部可覆盖机位）、每张成片的哈希与校平基准向量。
- `recut` 重开后直接复切已签出机位组（未签出需显式 `--allow-unsigned`）。源尺寸变化硬拒绝；尺寸相同但源像素、校平或取样参考已改时，列出变化并**仍按清单中的原参考复切，不静默替换批准过的画面**，退出码 `4` 提示存在参考变化；若复切成片哈希或校平向量漂移则退出码 `3`。

### 测试

```sh
npm run check          # 既有五项流程检查 + 覆盖规划 13 项单元/端到端测试
```

测试覆盖跨经缝展品、宽高比不同的候选、中心在画内但一角越界、两半分看不算、最小集合覆盖与并列优先顺序、超预算/无解报告，以及签出与参考变化下的复切血缘。
