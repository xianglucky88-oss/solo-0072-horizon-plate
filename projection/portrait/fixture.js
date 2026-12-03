// 验收夹具：带经缝标记的合成 2:1 全景，以及两张留边不同的竖版工艺单。
// 区域 A：斜向、贴近旧成片边缘、其视线在等距柱状图上跨过 ±180° 经缝；
// 区域 B：高纵跨矩形，在第二张工艺单上即使放到最广也无法满足边距。
import {raster} from '../raster.js';

export function fixturePanorama(width = 1024, height = 512) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const v = (y + .5) / height;
    const lat = (.5 - v) * 180;
    for (let x = 0; x < width; x++) {
      const u = (x + .5) / width;
      const lon = (u - .5) * 360;
      // 底色编码经纬度，保证点查可肉眼核对。
      let r = Math.floor(u * 255), g = Math.floor(v * 255), b = Math.floor(128 + 80 * Math.sin(lon * Math.PI / 30));
      // 经缝亮带：在 u=0/1 两侧连续出现，跨缝区域会取到另一侧纹素。
      const seamDist = Math.min(u, 1 - u);
      if (seamDist < .02) [r, g, b] = [255, 220, 40];
      // 经纬网格每 30°。
      if (Math.abs(((lon + 360) % 30)) < .6 || Math.abs(lat % 30) < .6) [r, g, b] = [235, 235, 235];
      // 地平线。
      if (Math.abs(lat) < .8) [r, g, b] = [255, 90, 90];
      data.set([r, g, b, 255], 4 * (y * width + x));
    }
  }
  return raster(width, height, data);
}

// 旧横版：600×360，水平视场 100°，方位 140° —— 右缘视线越过 ±180° 经缝并环绕。
export function fixtureJob() {
  const landscape = {
    width: 600,
    height: 360,
    view: {yaw: 140, pitch: 0, horizontalFov: 100},
    frameUp: [0, 1, 0],
    sampling: 'bilinear',
    visualPoint: {x: 380, y: 210}, // 偏离正中的主视觉点
    regions: [
      {
        id: 'seam-diagonal',
        inset: 12,
        // 斜向四边形，贴住旧成片最右缘；左侧顶点约 +178°、右侧顶点绕到约 -170°，
        // 在等距柱状图上越过 ±180° 缝、分居 u=0/1 两侧，采样须做经度循环。
        polygon: [{x: 492, y: 70}, {x: 599, y: 95}, {x: 596, y: 250}, {x: 488, y: 225}],
      },
      {
        id: 'tall-center',
        inset: 18,
        // 纵跨约 67% 成片高度的矩形，视线俯仰张角约 41°，是窄照片 sheet-b 的瓶颈。
        polygon: [{x: 270, y: 60}, {x: 330, y: 60}, {x: 330, y: 300}, {x: 270, y: 300}],
      },
    ],
  };
  return {
    portrait: {width: 600, height: 900},
    sampling: 'bilinear',
    target: {x: 420, y: 640}, // 按整张竖版像素定位，且不在照片正中
    landscape,
    sheets: [
      {
        id: 'sheet-a',
        margins: {top: 60, right: 40, bottom: 120, left: 80}, // 照片 480×720
        verticalFov: {min: 55, max: 95},
      },
      {
        id: 'sheet-b',
        margins: {top: 150, right: 90, bottom: 60, left: 110}, // 照片 400×690
        verticalFov: {min: 38, max: 52}, // 最广也装不下 tall-center
      },
    ],
  };
}
