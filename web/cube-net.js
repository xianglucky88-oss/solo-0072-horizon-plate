import {FACES} from '../projection/cube-faces.js';
const POSITION={up:[1,0],left:[0,1],front:[1,1],right:[2,1],back:[3,1],down:[1,2]};
// 按最终采用的朝向把六面转回规范方向，画成十字展开预览。
export function cubeNet(canvas,source){
  const size=source.size,cell=Math.max(1,Math.round(Math.min(size,248))),ctx=canvas.getContext('2d');
  canvas.width=4*cell;canvas.height=3*cell;
  for(const face of FACES){
    const full=document.createElement('canvas');full.width=full.height=size;
    full.getContext('2d').putImageData(new ImageData(source.faces[face].data,size,size),0,0);
    const [px,py]=POSITION[face];
    ctx.save();
    ctx.translate((px+.5)*cell,(py+.5)*cell);
    ctx.rotate(-source.rotations[face]*Math.PI/2);
    ctx.drawImage(full,-cell/2,-cell/2,cell,cell);
    ctx.restore();
    ctx.strokeStyle='#54717d';ctx.strokeRect(px*cell+.5,py*cell+.5,cell-1,cell-1);
  }
}
