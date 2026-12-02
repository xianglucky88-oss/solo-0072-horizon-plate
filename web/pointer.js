export function fraction(canvas,event){
  const box=canvas.getBoundingClientRect();
  const clamp=n=>Math.min(1,Math.max(0,n));
  return [clamp((event.clientX-box.left)/box.width),clamp((event.clientY-box.top)/box.height)];
}
