import zlib from 'node:zlib';

// 最小可用 PNG 编解码：支持 8 位真彩色/带透明通道（色型 2 与 6），
// 解码另支持灰度、带透明灰度与索引色；仅处理非交错（interlace=0）。
const PNG_SIGNATURE=Buffer.from([137,80,78,71,13,10,26,10]);

function u32(n){const b=Buffer.alloc(4);b.writeUInt32BE(n>>>0,0);return b;}
function chunk(type,data){
  const body=Buffer.concat([Buffer.from(type,'ascii'),data]);
  const crc=Buffer.alloc(4);crc.writeUInt32BE(zlib.crc32(body)>>>0,0);
  return Buffer.concat([u32(data.length),body,crc]);
}

export function encodePNG({width,height,data}){
  if(!Number.isInteger(width)||!Number.isInteger(height))throw Error('PNG 尺寸需为整数。');
  if(data.length!==width*height*4)throw Error('PNG 像素数据长度与尺寸不符。');
  const colorType=6; // RGBA
  const ihdr=Buffer.alloc(13);
  ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);
  ihdr[8]=8;ihdr[9]=colorType;ihdr[10]=0;ihdr[11]=0;ihdr[12]=0;
  const stride=width*4;
  const raw=Buffer.alloc((stride+1)*height);
  for(let y=0;y<height;y++){
    raw[y*(stride+1)]=0; // filter type 0
    raw.set(data.subarray(y*stride,(y+1)*stride),y*(stride+1)+1);
  }
  return Buffer.concat([PNG_SIGNATURE,chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}

function paeth(a,b,c){
  const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);
  return pa<=pb&&pa<=pc?a:pb<=pc?b:c;
}

export function decodePNG(buffer){
  if(!PNG_SIGNATURE.equals(buffer.subarray(0,8)))throw Error('不是有效的 PNG 文件。');
  let offset=8,width=0,height=0,bitDepth=0,colorType=0,interlace=0,palette=null,transparency=null;
  const idat=[];
  while(offset<buffer.length){
    const length=buffer.readUInt32BE(offset);
    const type=buffer.toString('ascii',offset+4,offset+8);
    const body=buffer.subarray(offset+8,offset+8+length);
    if(type==='IHDR'){
      width=body.readUInt32BE(0);height=body.readUInt32BE(4);
      bitDepth=body[8];colorType=body[9];interlace=body[12];
    }else if(type==='PLTE')palette=body;
    else if(type==='tRNS')transparency=body;
    else if(type==='IDAT')idat.push(body);
    else if(type==='IEND')break;
    offset+=12+length;
  }
  if(interlace!==0)throw Error('暂不支持交错 PNG。');
  if(bitDepth!==8)throw Error('仅支持 8 位 PNG。');
  const channels={0:1,2:3,3:1,4:2,6:4}[colorType];
  if(!channels)throw Error(`不支持的 PNG 色型 ${colorType}。`);
  const inflated=zlib.inflateSync(Buffer.concat(idat));
  const stride=width*channels;
  const out=new Uint8ClampedArray(width*height*4);
  const prev=Buffer.alloc(stride);
  let pos=0;
  for(let y=0;y<height;y++){
    const filter=inflated[pos++];
    const line=Buffer.from(inflated.buffer,inflated.byteOffset+pos,stride);
    const recon=Buffer.alloc(stride);
    for(let x=0;x<stride;x++){
      const raw=line[x],a=x>=channels?recon[x-channels]:0,b=prev[x],c=x>=channels?prev[x-channels]:0;
      recon[x]=(filter===0?raw:filter===1?raw+a:filter===2?raw+b:filter===3?raw+((a+b)>>1):
        filter===4?raw+paeth(a,b,c):0)&255;
    }
    recon.copy(prev);pos+=stride;
    for(let x=0;x<width;x++){
      let r,g,b,al=255;
      const s=x*channels,o=(y*width+x)*4;
      if(colorType===6){[r,g,b,al]=[recon[s],recon[s+1],recon[s+2],recon[s+3]];}
      else if(colorType===2){[r,g,b]=[recon[s],recon[s+1],recon[s+2]];}
      else if(colorType===3){
        const idx=recon[s];const ps=idx*3;
        [r,g,b]=[palette[ps],palette[ps+1],palette[ps+2]];
        if(transparency&&idx<transparency.length)al=transparency[idx];
      }else if(colorType===0){r=g=b=recon[s];if(transparency)al=transparency[0]??255;}
      else if(colorType===4){r=g=b=recon[s];al=recon[s+1];}
      out[o]=r;out[o+1]=g;out[o+2]=b;out[o+3]=al;
    }
  }
  return {width,height,data:out};
}
