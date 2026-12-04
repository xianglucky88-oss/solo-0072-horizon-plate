import {mod, radians} from './angle.js';
import {toRay} from './sphere.js';

// 展品是带球面边界的区块：经度跨度按 (lon1-lon0) 模 360 计算，
// 因此 lon1<lon0 即表示跨越 ±180° 接缝（等价于 ERP 图上 u=0/1 的经缝）。
export function sphericalBlock(input){
  const b={...input};
  for(const key of ['lon0','lon1','lat0','lat1'])
    if(!Number.isFinite(b[key]))throw Error(`展品 ${b.id??'?'} 的 ${key} 必须是数字。`);
  if(b.lon0<-360||b.lon0>360||b.lon1<-360||b.lon1>360)throw Error('展品经度需在 ±360° 内。');
  if(b.lat0<-89||b.lat1>89||b.lat0>=b.lat1)throw Error(`展品 ${b.id??'?'} 的纬度区间无效，需 -89 至 89 且 lat0<lat1。`);
  const lonWidth=mod(b.lon1-b.lon0,360);
  if(!(lonWidth>0)||lonWidth>=180)throw Error(`展品 ${b.id??'?'} 经度跨度需在 0 至 180° 之间。`);
  if(b.lat1-b.lat0>=178)throw Error(`展品 ${b.id??'?'} 纬度跨度过大。`);
  return {id:String(b.id??''),lon0:mod(b.lon0,360),lon1:mod(b.lon1,360),lonWidth,
    lat0:b.lat0,lat1:b.lat1,latWidth:b.lat1-b.lat0};
}

// 展开坐标：u/v ∈ [0,1]，经度沿不回卷的展开轴取值，跨缝区块也保持连续。
export function blockPoint(block,u,v){
  const lon=block.lon0+u*block.lonWidth;
  const lat=block.lat0+v*block.latWidth;
  return {lon,lat,ray:toRay(0.5+radians(lon)/(2*Math.PI),0.5-radians(lat)/Math.PI),
    edge:(u===0||u===1||v===0||v===1)};
}

// (subdivisions+1)^2 的经纬网格，含四条边、四角与内部点；返回的 lon 为不回卷度数。
export function blockGrid(block,subdivisions=48){
  if(!Number.isInteger(subdivisions)||subdivisions<1||subdivisions>400)throw Error('每边采样数需为 1–400 的整数。');
  const points=[];
  for(let j=0;j<=subdivisions;j++)for(let i=0;i<=subdivisions;i++)
    points.push(blockPoint(block,i/subdivisions,j/subdivisions));
  return points;
}
