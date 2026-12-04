export function raster(width,height,data){
  if(!Number.isInteger(width)||!Number.isInteger(height)||width!==height*2||height<16||width>4096||
     !(data instanceof Uint8ClampedArray)||data.length!==width*height*4)
    throw Error('需要宽高比 2:1 的全景图，宽度为 32–4096 像素。');
  return {kind:'equirect',width,height,data};
}
