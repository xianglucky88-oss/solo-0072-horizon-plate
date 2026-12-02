import {horizonV} from '../projection/horizon-line.js';
export function overlay(canvas,points,up){
  const ctx=canvas.getContext('2d'), {width,height}=canvas;
  ctx.clearRect(0,0,width,height);ctx.strokeStyle='#ffd071';ctx.lineWidth=2;
  if(up){
    ctx.beginPath();for(let x=0;x<=width;x++){
      const y=horizonV(up,x/width)*height;
      if(x)ctx.lineTo(x,y);else ctx.moveTo(x,y);
    }ctx.stroke();
  }
  for(const [u,v] of points){ctx.beginPath();ctx.arc(u*width,v*height,5,0,Math.PI*2);ctx.stroke();}
}
