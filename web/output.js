export function draw(canvas,image){
  canvas.width=image.width;canvas.height=image.height;
  canvas.getContext('2d').putImageData(new ImageData(image.pixels,image.width,image.height),0,0);
}
