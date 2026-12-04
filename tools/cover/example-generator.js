import {mkdir, writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {encodePNG} from './png-codec.js';

const here=dirname(fileURLToPath(import.meta.url));
const target=join(here,'..','..','examples');

// 生成带三个展品色块的 720x360 ERP 全景；每个展品区域填可识别的纯色并加深色边框。
function makePanorama(){
  const width=720,height=360;
  const data=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const u=(x+0.5)/width,v=(y+0.5)/height;
    const sky=[38+40*v,72+60*v,110+80*v];
    data.set([...sky,255],4*(y*width+x));
  }
  const exhibits=[
    {id:'E1',lon0:340,lon1:20,lat0:-12,lat1:12,color:[220,70,60]},   // 跨经缝
    {id:'E2',lon0:60,lon1:100,lat0:-8,lat1:8,color:[70,180,90]},
    {id:'E3',lon0:200,lon1:240,lat0:-30,lat1:30,color:[230,180,50]}
  ];
  for(const e of exhibits){
    const lonW=(e.lon1-e.lon0+360)%360;
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const u=(x+0.5)/width,v=(y+0.5)/height;
      const lon=((u-0.5)*360+360)%360,lat=(0.5-v)*180;
      let du=(lon-e.lon0+360)%360;
      if(du>lonW)continue;
      if(lat<e.lat0||lat>e.lat1)continue;
      const border=du<1.2||du>lonW-1.2||lat<e.lat0+1||lat>e.lat1-1;
      data.set(border?[20,20,20,255]:[...e.color,255],4*(y*width+x));
    }
  }
  return {width,height,data};
}

// 合法机位（全部满足 camera() 的 fov/尺寸约束），顺序即馆方给定优先级。
function makeJob(){
  return {
    source:{path:join(target,'panorama.png')},
    anchors:null,
    sampling:'bilinear',
    margin:{top:6,right:6,bottom:6,left:6},
    minProjectionPx:24,
    subdivisions:64,
    budget:4,
    exhibits:[
      {id:'E1',lon0:340,lon1:20,lat0:-12,lat1:12},
      {id:'E2',lon0:60,lon1:100,lat0:-8,lat1:8},
      {id:'E3',lon0:200,lon1:240,lat0:-30,lat1:30}
    ],
    cameras:[
      {id:'C1',yaw:0,pitch:0,fov:90,width:320,height:240},    // 方形感画幅，跨缝展品 E1 居中
      {id:'C2',yaw:80,pitch:0,fov:80,width:400,height:180},   // 宽画幅，覆盖 E2
      {id:'C3',yaw:220,pitch:0,fov:100,width:260,height:300}, // 高画幅候选，覆盖 E3
      {id:'C4',yaw:222,pitch:28,fov:70,width:260,height:300}, // E3 中心在画内但一角越界
      {id:'C5',yaw:180,pitch:0,fov:60,width:200,height:200}   // 看不全任何整件
    ]
  };
}

export async function generateExample(){
  await mkdir(target,{recursive:true});
  const image=makePanorama();
  await writeFile(join(target,'panorama.png'),encodePNG(image));
  await writeFile(join(target,'job.json'),JSON.stringify(makeJob(),null,2)+'\n');
  return target;
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const dir=await generateExample();
  console.log(`示例已写入 ${dir}`);
}
