import {horizonV} from '../projection/horizon-line.js';

// 源图叠加层：地平线、校平标记、当前透视画幅的覆盖边线与地标。
// 覆盖边线来自实际成像核，跨接缝时已分段，绝不横跨整张源图。
export function overlay(canvas,{points,up,segments,marks}){
  const ctx=canvas.getContext('2d'), {width,height}=canvas;
  ctx.clearRect(0,0,width,height);
  if(up){
    ctx.strokeStyle='#ffd071';ctx.lineWidth=2;
    ctx.beginPath();for(let x=0;x<=width;x++){
      const y=horizonV(up,x/width)*height;
      if(x)ctx.lineTo(x,y);else ctx.moveTo(x,y);
    }
    ctx.stroke();
  }
  if(segments&&segments.length){
    ctx.strokeStyle='#7fe6c4';ctx.lineWidth=2;
    for(const segment of segments){
      ctx.beginPath();
      segment.forEach((p,i)=>{if(i)ctx.lineTo(p.x,p.y);else ctx.moveTo(p.x,p.y);});
      ctx.stroke();
    }
  }
  ctx.strokeStyle='#ffb3c1';ctx.lineWidth=2;
  for(const [u,v] of points){
    ctx.beginPath();ctx.arc(u*width,v*height,5,0,Math.PI*2);ctx.stroke();
  }
  if(marks){
    ctx.font='600 13px system-ui,sans-serif';
    for(const mark of marks){
      // 地标固定在其录入的源图经度上；等价经缝由导入/交接检查负责。
      const x=mark.u*width, y=mark.v*height;
      ctx.strokeStyle=mark.state==='inside'?'#b8f2a0':mark.state==='behind'?'#c9a3ff':'#8c9299';
      ctx.beginPath();ctx.arc(x,y,6,0,Math.PI*2);ctx.stroke();
      ctx.fillStyle=ctx.strokeStyle;ctx.fillText(String(mark.id),x+8,y-7);
    }
  }
}
