// 整批存档：自包含，换一台没有旧档案的机器也能独立重开。
// 通过源图内容指纹拒绝“相同尺寸但不同源图”的误复切。

async function sha256Bytes(bytes){
  if(globalThis.crypto?.subtle){
    const digest=await globalThis.crypto.subtle.digest('SHA-256',bytes);
    return [...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');
  }
  const {createHash}=await import('node:crypto');
  return createHash('sha256').update(Buffer.from(bytes)).digest('hex');
}
export async function fingerprint(source){
  const bytes=source.data instanceof Uint8ClampedArray?new Uint8Array(source.data.buffer):source.data;
  return sha256Bytes(bytes);
}

function toBase64(bytes){
  if(globalThis.btoa){
    let bin='';const chunk=0x8000;
    for(let i=0;i<bytes.length;i+=chunk)bin+=String.fromCharCode(...bytes.subarray(i,i+chunk));
    return btoa(bin);
  }
  return Buffer.from(bytes).toString('base64');
}
function fromBase64(text){
  if(globalThis.atob){
    const bin=atob(text),out=new Uint8Array(bin.length);
    for(let i=0;i<bin.length;i++)out[i]=bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(text,'base64'));
}

// 保存整批。embedSource=true 时把源图 RGBA 一并写入，保证离线可独立重开。
export async function saveBatch(migration,source,{embedSource=true}={}){
  const fp=migration.source?.fingerprint??await fingerprint(source);
  const payload={...migration,
    source:{width:source.width,height:source.height,fingerprint:fp,
      embedded:embedSource?{format:'rgba8',data:toBase64(source.data)}:null}};
  return JSON.stringify(payload,null,2)+'\n';
}

export async function openBatch(text,source){
  const payload=typeof text==='string'?JSON.parse(text):text;
  if(payload.kind!=='dome-migration'||payload.version!==2)throw Error('不是可识别的整批迁移存档。');
  let restored=source??null;
  if(!restored&&payload.source?.embedded){
    const data=new Uint8ClampedArray(fromBase64(payload.source.embedded.data));
    restored={width:payload.source.width,height:payload.source.height,data};
  }
  if(!restored)throw Error('缺少源图，且存档未内嵌源图数据。');
  if(restored.width!==payload.source.width||restored.height!==payload.source.height)
    throw Error('拒绝复切：源图尺寸与存档不一致。');
  const fp=await fingerprint(restored);
  if(fp!==payload.source.fingerprint)
    throw Error('拒绝误复切：源图尺寸相同但内容指纹不同，可能换了一张同尺寸的源图。');
  return {batch:payload,source:restored,fingerprint:fp};
}

// 不依赖整批存档，单独核对一张源图是否与记录吻合（供导入环节使用）。
export async function assertSourceMatches(source,record){
  if(source.width!==record.width||source.height!==record.height)
    throw Error('拒绝复切：源图尺寸与记录不一致。');
  const fp=await fingerprint(source);
  if(fp!==record.fingerprint)
    throw Error('拒绝误复切：源图尺寸相同但内容指纹不同。');
  return fp;
}
