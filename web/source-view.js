export function sourceView(canvas,source){
  const full=document.createElement('canvas');full.width=source.width;full.height=source.height;
  full.getContext('2d').putImageData(new ImageData(source.data,source.width,source.height),0,0);
  canvas.width=Math.min(source.width,1000);canvas.height=canvas.width/2;
  const ctx=canvas.getContext('2d');ctx.drawImage(full,0,0,canvas.width,canvas.height);
}
