// 内置“穹顶扫描档案”演示数据（浏览器首开与 tools/archive-check.js 共用）。
//
// 网格与内置示例源图同为 720×360（2:1）。坐标单位是纹素索引：整数为纹素中心，
// 接缝（零经线）在列 719 与列 0 之间，规范边坐标 at=719.5（等价 -0.5）。
//
// 两个规定的跨接缝核对点：
//   A：落点网格坐标 gx=-0.1（权重 0.9 在中心纹素 (0,90)，0.1 在相邻接缝纹素 (719,90)）。
//      中心纹素在每份记录中都曝光；相邻贡献 (719,90) 只有 ba-full 一份记录曝光
//      （ba-seam-stop 的接缝列只覆盖 110..170 行；ba-mid-gap 同样）。
//   B：落点 gx=-0.5（(719,130) 与 (0,130) 各半权重），两侧在所有记录中都实拍；
//      唯独 ba-seam-stop 把接缝边 719.5 声明为停扫边，禁止平滑借色。
import {demo} from '../demo.js';
import {STATUS} from './decision.js';

export const ARCHIVE_ID = 'dome-scan-demo-720x360';
export const GRID = {width: 720, height: 360};
export const SEAM_EDGE_AT = 719.5;

export function createDemoArchive() {
  return {
    id: ARCHIVE_ID,
    width: GRID.width,
    height: GRID.height,
    versions: [
      {
        id: 'V-A', label: '档案版本 甲（整轮 A 案）',
        bands: [
          {
            id: 'BA', label: '北扫描带（行 60–170）', rows: [60, 170],
            records: [
              {
                id: 'ba-full', label: '停扫记录 BA-1：全程连续，接缝闭合可借色',
                coverage: [
                  {columns: [0, 499], rows: [60, 170]},
                  {columns: [541, 719], rows: [60, 170]},
                ],
                barriers: [],
              },
              {
                id: 'ba-seam-stop', label: '停扫记录 BA-2：零经处停扫，接缝边禁止借色',
                coverage: [
                  {columns: [0, 499], rows: [60, 170]},
                  {columns: [541, 718], rows: [60, 170]},
                  {columns: [719, 719], rows: [110, 170]},
                ],
                barriers: [
                  {at: SEAM_EDGE_AT, axis: 'v', kind: 'stop', label: '零经线（网格接缝）停扫边'},
                ],
              },
              {
                id: 'ba-mid-gap', label: '停扫记录 BA-3：中段停扫，接缝侧行段缺失',
                coverage: [
                  {columns: [0, 499], rows: [60, 170]},
                  {columns: [541, 718], rows: [60, 170]},
                  {columns: [719, 719], rows: [110, 170]},
                ],
                barriers: [
                  {at: 300.5, axis: 'v', kind: 'stop', label: 'BA-3 中段停扫边（列 300/301 之间）'},
                ],
              },
            ],
          },
          {
            id: 'BB', label: '南扫描带（行 180–290）', rows: [180, 290],
            records: [
              {
                id: 'bb-full', label: '停扫记录 BB-1：全程连续',
                coverage: [{columns: [0, 719], rows: [180, 290]}],
                barriers: [],
              },
              {
                id: 'bb-stop', label: '停扫记录 BB-2：中段缺口与停扫边',
                coverage: [
                  {columns: [0, 329], rows: [180, 290]},
                  {columns: [380, 719], rows: [180, 290]},
                ],
                barriers: [
                  {at: 329.5, axis: 'v', kind: 'stop', label: 'BB-2 中段停扫边（列 329/330 之间）'},
                ],
              },
            ],
          },
        ],
      },
      {
        id: 'V-B', label: '档案版本 乙（整轮 B 案，与 R-02 缺拍区冲突）',
        bands: [
          {
            id: 'BA', label: '北扫描带（行 60–170）', rows: [60, 170],
            records: [
              {
                id: 'v2-ba-full', label: '停扫记录乙-BA-1：整带扫通（覆盖 R-02 缺口）',
                coverage: [{columns: [0, 719], rows: [60, 170]}],
                barriers: [],
              },
              {
                id: 'v2-ba-stop', label: '停扫记录乙-BA-2：整带扫通但接缝停扫',
                coverage: [{columns: [0, 719], rows: [60, 170]}],
                barriers: [{at: SEAM_EDGE_AT, axis: 'v', kind: 'stop', label: '乙案接缝停扫边'}],
              },
            ],
          },
          {
            id: 'BB', label: '南扫描带（行 180–290）', rows: [180, 290],
            records: [
              {
                id: 'v2-bb-full', label: '停扫记录乙-BB-1：全程连续',
                coverage: [{columns: [0, 719], rows: [180, 290]}],
                barriers: [],
              },
            ],
          },
        ],
      },
    ],
  };
}

// 馆方在首版中已提交的编号确认区（正式证据）。
export function createDemoEvidence() {
  return [
    {
      id: 'R-01', status: 'exposed',
      columns: [100, 200], rows: [80, 140], wrap: false,
      note: '馆方核对：北带中部编号区确认真实曝光。',
    },
    {
      id: 'R-02', status: 'missing',
      columns: [500, 540], rows: [80, 140], wrap: false,
      note: '馆方核对：北带 500–540 列整段确认缺拍。',
    },
  ];
}

// 演示“新增确认导致矛盾回退”的证据：与 R-01 曝光区直接重叠的缺拍区。
export function createContradictionConfirmation() {
  return {
    id: 'R-99', status: 'missing',
    columns: [100, 120], rows: [80, 100], wrap: false,
    note: '修复人员试提交：与 R-01 的曝光确认重叠。',
  };
}

// 点查中“试新增”的跨零经线曝光确认（仅试验，不进入正式证据）。
export function trialSeamConfirmation(id, row) {
  return {
    id, status: 'exposed',
    columns: [719, 0], rows: [row, row], wrap: true,
    note: '点查试验：跨零经线确认接缝两侧纹素曝光。', trial: true,
  };
}

// 与内置示例同款的 720×360 源图，再打上核对标记：
// 接缝两侧标记色、以及一个自身 alpha=0 的“实拍透明”纹素。
export function createArchiveSource() {
  const source = demo();
  const paint = (col, row, rgba) => {
    const i = 4 * (row * source.width + col);
    source.data.set(rgba, i);
  };
  // A/B 核对行的接缝标记色，便于在审计与环绕取样中辨认确实越过接缝。
  for (const row of [90, 130]) {
    paint(0, row, [0, 240, 255, 255]);       // 接缝左缘（u≈0 侧，列 0）：青
    paint(719, row, [255, 0, 240, 255]);     // 接缝右缘（列 719）：品红
  }
  // C 点：所有档案解释都认为曝光，但原图源文件该纹素 alpha=0 —— 实拍透明。
  paint(200, 200, [0, 0, 0, 0]);
  return source;
}

const uFromGridX = gx => (gx + 0.5) / GRID.width;
const vFromGridY = gy => (gy + 0.5) / GRID.height;

// 四个规定/分类核对落点（坐标直接来自上面的网格设计）。
export const DEMO_PROBES = [
  {
    id: 'A', button: 'probe-a', title: '核对点 A · 跨接缝相邻贡献分歧',
    u: uFromGridX(-0.1), v: vFromGridY(90),
    grid: {gx: -0.1, gy: 90},
    expectStatus: STATUS.DISAGREEMENT,
    expectCornerTexel: '719,90',
    expectSoleExposingRecord: 'ba-full',
    trialExclude: 'ba-full',
    trialExcludeExpectStatus: STATUS.UNEXPOSED,
    trialConfirmRow: 90,
    trialConfirmExpectStatus: STATUS.OK,
  },
  {
    id: 'B', button: 'probe-b', title: '核对点 B · 两侧实拍但禁跨停扫边',
    u: uFromGridX(-0.5), v: vFromGridY(130),
    grid: {gx: -0.5, gy: 130},
    expectStatus: STATUS.EDGE_BLOCKED,
    expectBarrierRecord: 'ba-seam-stop',
    trialExclude: 'ba-seam-stop',
    trialExcludeExpectStatus: STATUS.OK,
    trialConfirmRow: 130,
    trialConfirmExpectStatus: STATUS.EDGE_BLOCKED,
  },
  {
    id: 'C', button: 'probe-shot', title: '核对点 C · 原图像素实拍透明',
    u: uFromGridX(200), v: vFromGridY(200),
    grid: {gx: 200, gy: 200},
    expectStatus: STATUS.SHOT_TRANSPARENT,
    expectCornerTexel: '200,200',
  },
  {
    id: 'D', button: 'probe-miss', title: '核对点 D · 编号确认缺拍',
    u: uFromGridX(520), v: vFromGridY(110),
    grid: {gx: 520, gy: 110},
    expectStatus: STATUS.CONFIRMED_MISSING,
    expectRegionId: 'R-02',
    expectCornerTexel: '520,110',
  },
];

export function createDemoScenario() {
  const archive = createDemoArchive();
  return {
    archive,
    evidence: createDemoEvidence(),
    source: createArchiveSource(),
    probes: DEMO_PROBES,
    contradiction: createContradictionConfirmation(),
    trialSeamConfirmation: trialSeamConfirmation,
  };
}
