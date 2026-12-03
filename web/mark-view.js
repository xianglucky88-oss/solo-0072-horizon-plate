// 成片上的地标叠加层：只画落点在画内的地标，编号与源图一致。
export function markView(canvas,marks,width,height){
  // 尺寸变化会重置画布；先清空再统一设置，避免残留。
  canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d');
  ctx.clearRect(0,0,width,height);
  ctx.strokeStyle='#b8f2a0';
  ctx.fillStyle='#b8f2a0';
  ctx.font='600 13px system-ui,sans-serif';
  ctx.lineWidth=2;
  for(const mark of marks){
    if(mark.state!=='inside')continue;
    ctx.beginPath();ctx.arc(mark.x,mark.y,6,0,Math.PI*2);ctx.stroke();
    ctx.fillText(String(mark.id),mark.x+8,mark.y-7);
  }
}
