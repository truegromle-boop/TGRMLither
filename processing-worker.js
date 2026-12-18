"use strict";

const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const MAX_ASCII_OUTPUT_PIXELS=4000000,MAX_WORKER_IMAGE_PIXELS=24000000;
const workerResourceMetrics={scratchCanvasesCreated:0,scratchCanvasesReleased:0,scratchPixelsReleased:0,sourceBitmapsClosed:0,processBitmapsClosed:0,outputBitmapsTransferred:0,outputBitmapsClosed:0};
const releasedWorkerCanvases=new WeakSet();
let activeCanvasAllocation=null;
const document={
  createElement(tag){
    if(tag!=="canvas")throw new Error("Unsupported worker element: "+tag);
    const canvas=new OffscreenCanvas(1,1);
    if(activeCanvasAllocation){activeCanvasAllocation.push(canvas);workerResourceMetrics.scratchCanvasesCreated++}
    return canvas;
  }
};
function releaseWorkerCanvas(canvas){
  if(!canvas||releasedWorkerCanvases.has(canvas))return;
  releasedWorkerCanvases.add(canvas);
  const pixels=Math.max(0,Number(canvas.width)||0)*Math.max(0,Number(canvas.height)||0);
  try{canvas.width=0;canvas.height=0}catch(error){}
  workerResourceMetrics.scratchCanvasesReleased++;
  workerResourceMetrics.scratchPixelsReleased+=pixels;
}
function releaseWorkerBitmap(bitmap,kind="process"){
  if(!bitmap||typeof bitmap.close!=="function")return;
  try{bitmap.close()}catch(error){}
  const key=kind==="source"?"sourceBitmapsClosed":kind==="output"?"outputBitmapsClosed":"processBitmapsClosed";
  workerResourceMetrics[key]++;
}
function workerResourceSnapshot(){
  let sourcePixels=0;
  for(const bitmap of sourceImages.values())sourcePixels+=Math.max(0,Number(bitmap.width)||0)*Math.max(0,Number(bitmap.height)||0);
  return {...workerResourceMetrics,sourceCount:sourceImages.size,sourcePixels,baseCacheHits:workerBaseCacheHits,baseCacheMisses:workerBaseCacheMisses};
}
function runTrackedProcess(bitmap,cfg,paletteColors,kind){
  const previousScope=activeCanvasAllocation,allocated=[];
  activeCanvasAllocation=allocated;
  let result=null;
  try{result=processImage(bitmap,cfg,paletteColors,kind)}
  catch(error){for(const canvas of allocated)releaseWorkerCanvas(canvas);throw error}
  finally{activeCanvasAllocation=previousScope}
  for(const canvas of allocated)if(canvas!==result?.canvas)releaseWorkerCanvas(canvas);
  return {result,releaseOutput:()=>releaseWorkerCanvas(result?.canvas)};
}
function runTrackedPreview(bitmap,sourceId,cfg,paletteColors,kind){
  const previousScope=activeCanvasAllocation,allocated=[];
  activeCanvasAllocation=allocated;
  let result=null;
  try{
    configure(cfg,paletteColors);
    let canvas;
    if(kind==="script"||(kind==="batch"&&s.algorithm==="ascii"))canvas=makeAscii(bitmap,s);
    else if(kind==="video")canvas=rasterPipeline(bitmap,s);
    else{
      const signature=rasterBaseSignature(s,paletteColors);
      let base=null;
      if(workerBaseCache.canvas&&workerBaseCache.sourceId===sourceId&&workerBaseCache.sourceRef===bitmap&&workerBaseCache.signature===signature){base=workerBaseCache.canvas;workerBaseCacheHits++;}
      else{
        workerBaseCacheMisses++;
        const freshBase=rasterBase(bitmap,s),cacheCanvas=new OffscreenCanvas(freshBase.width,freshBase.height),cacheContext=cacheCanvas.getContext("2d");
        if(!cacheContext)throw new Error("Worker cache 2D context unavailable");
        cacheContext.drawImage(freshBase,0,0);
        clearWorkerBaseCache();
        workerBaseCache.sourceId=sourceId;workerBaseCache.sourceRef=bitmap;workerBaseCache.signature=signature;workerBaseCache.canvas=cacheCanvas;
        base=cacheCanvas;
      }
      canvas=finishRasterPipeline(base,bitmap,s);
    }
    result={canvas,ascii,width:canvas.width,height:canvas.height,asciiRowsLimited:!!canvas.tgrmlitherAsciiRowsLimited,asciiNaturalRows:canvas.tgrmlitherAsciiNaturalRows||0,asciiRows:canvas.tgrmlitherAsciiRows||0};
  }catch(error){for(const canvas of allocated)releaseWorkerCanvas(canvas);throw error}
  finally{activeCanvasAllocation=previousScope}
  for(const canvas of allocated)if(canvas!==result?.canvas)releaseWorkerCanvas(canvas);
  return {result,releaseOutput:()=>releaseWorkerCanvas(result?.canvas)};
}
let s={},pal={},ascii="";
const def={shapeBands:[
  {shape:"circle",size:55,color:"#334b2b",rotation:0,customPath:"",customViewBox:[0,0,100,100]},
  {shape:"circle",size:70,color:"#7a9a47",rotation:0,customPath:"",customViewBox:[0,0,100,100]},
  {shape:"circle",size:85,color:"#b8d785",rotation:0,customPath:"",customViewBox:[0,0,100,100]},
  {shape:"circle",size:100,color:"#d9efad",rotation:0,customPath:"",customViewBox:[0,0,100,100]}
]};
const sourceImages=new Map();
const workerBaseCache={sourceId:0,sourceRef:null,signature:"",canvas:null};
let workerBaseCacheHits=0,workerBaseCacheMisses=0;
function clearWorkerBaseCache(){
  if(workerBaseCache.canvas){try{workerBaseCache.canvas.width=0;workerBaseCache.canvas.height=0}catch(error){}}
  workerBaseCache.sourceId=0;workerBaseCache.sourceRef=null;workerBaseCache.signature="";workerBaseCache.canvas=null;
}

function configure(cfg,paletteColors){
  s=cfg&&typeof cfg==="object"?cfg:{};
  const colors=Array.isArray(paletteColors)&&paletteColors.length>=2?paletteColors:["#10160f","#334b2b","#7a9a47","#d9efad"];
  pal={[String(s.palette||"moss")]:{c:colors}};
  ascii="";
}
function processImage(bitmap,cfg,paletteColors,kind){
  configure(cfg,paletteColors);
  let canvas;
  if(kind==="video")canvas=rasterPipeline(bitmap,s);
  else if(kind==="script"||((kind==="batch")&&s.algorithm==="ascii"))canvas=makeAscii(bitmap,s);
  else canvas=rasterPipeline(bitmap,s);
  return {
    canvas,
    ascii,
    width:canvas.width,
    height:canvas.height,
    asciiRowsLimited:!!canvas.tgrmlitherAsciiRowsLimited,
    asciiNaturalRows:canvas.tgrmlitherAsciiNaturalRows||0,
    asciiRows:canvas.tgrmlitherAsciiRows||0
  };
}
function sendBitmap(id,result,extra={}){
  const width=result.width||result.canvas.width,height=result.height||result.canvas.height;
  let bitmap=null,transferred=false;
  try{
    bitmap=result.canvas.transferToImageBitmap();
    releaseWorkerCanvas(result.canvas);
    workerResourceMetrics.outputBitmapsTransferred++;
    try{
      self.postMessage({id,type:"result",bitmap,width,height,ascii:result.ascii,
        asciiRowsLimited:result.asciiRowsLimited,asciiNaturalRows:result.asciiNaturalRows,asciiRows:result.asciiRows,
        workerResources:workerResourceSnapshot(),...extra},[bitmap]);
      transferred=true;
    }catch(error){
      workerResourceMetrics.outputBitmapsTransferred--;
      throw error;
    }
  }finally{
    if(bitmap&&!transferred)releaseWorkerBitmap(bitmap,"output");
  }
}

async function handleMessage(data){
  const {id,type}=data||{};
  if(type==="set-source"){
    const bitmap=data.bitmap,pixels=Math.max(0,Number(bitmap?.width)||0)*Math.max(0,Number(bitmap?.height)||0);
    if(!bitmap||!pixels||pixels>MAX_WORKER_IMAGE_PIXELS){releaseWorkerBitmap(bitmap,"source");throw new Error("Worker source image exceeds the pixel budget")}
    clearWorkerBaseCache();
    for(const [oldId,old] of sourceImages){releaseWorkerBitmap(old,"source");sourceImages.delete(oldId)}
    sourceImages.set(data.sourceId,bitmap);
    self.postMessage({id,type:"source-ready",sourceId:data.sourceId,workerResources:workerResourceSnapshot()});
    return;
  }
  if(type==="clear-source"){
    const old=sourceImages.get(data.sourceId);
    if(old)releaseWorkerBitmap(old,"source");
    sourceImages.delete(data.sourceId);
    clearWorkerBaseCache();
    self.postMessage({id,type:"source-cleared",sourceId:data.sourceId,workerResources:workerResourceSnapshot()});
    return;
  }
  if(type==="resources"){
    self.postMessage({id,type:"resources",workerResources:workerResourceSnapshot()});
    return;
  }
  if(type==="render"){
    const image=sourceImages.get(data.sourceId);
    if(!image)throw new Error("Worker source image is missing");
    const task=runTrackedPreview(image,data.sourceId,data.cfg,data.paletteColors,data.kind||"preview");
    try{sendBitmap(id,task.result,{sourceId:data.sourceId,renderRevision:data.renderRevision})}
    finally{task.releaseOutput()}
    return;
  }
  if(type==="process"){
    const image=data.bitmap;
    let task=null,inputClosed=false;
    try{
      const pixels=Math.max(0,Number(image?.width)||0)*Math.max(0,Number(image?.height)||0);
      if(!image||!pixels||pixels>MAX_WORKER_IMAGE_PIXELS)throw new Error("Worker processing image exceeds the pixel budget");
      task=runTrackedProcess(image,data.cfg,data.paletteColors,data.kind||"batch");
      releaseWorkerBitmap(image,"process");inputClosed=true;
      if(data.outputType==="blob"){
        const options={type:data.mimeType||"image/png"};
        if(Number.isFinite(Number(data.quality)))options.quality=Math.max(0,Math.min(1,Number(data.quality)));
        const blob=await task.result.canvas.convertToBlob(options);
        task.releaseOutput();
        self.postMessage({id,type:"result",blob,width:task.result.width,height:task.result.height,ascii:task.result.ascii,
          asciiRowsLimited:task.result.asciiRowsLimited,asciiNaturalRows:task.result.asciiNaturalRows,asciiRows:task.result.asciiRows,
          workerResources:workerResourceSnapshot()});
      }else sendBitmap(id,task.result,{width:task.result.width,height:task.result.height});
    }finally{
      task?.releaseOutput();
      if(!inputClosed)releaseWorkerBitmap(image,"process");
    }
    return;
  }
  throw new Error("Unknown processing worker message: "+type);
}
self.onmessage=event=>{
  const data=event.data||{};
  handleMessage(data).catch(error=>{
    self.postMessage({id:data.id,type:"error",message:error&&error.message?String(error.message):"Processing failed"});
  });
};

function hex(h){return [parseInt(h.slice(1,3),16),parseInt(h.slice(3,5),16),parseInt(h.slice(5,7),16)]}
function lumin(r,g,b){return .2126*r+.7152*g+.0722*b}

function colors(){let base=(pal[s.palette]||pal.moss).c.map(hex).sort((a,b)=>lumin(...a)-lumin(...b));if(s.colorMode==="mono")base=[[0,0,0],[255,255,255]];if(s.colorMode==="duo")base=[base[0],base[base.length-1]];const count=s.colorMode==="duo"?2:clamp(Number(s.levels)||4,2,16);if(count===base.length)return base;const result=[];for(let i=0;i<count;i++){const pos=i*(base.length-1)/(count-1),lo=Math.floor(pos),hi=Math.min(base.length-1,Math.ceil(pos)),t=pos-lo;result.push(base[lo].map((v,k)=>Math.round(v*(1-t)+base[hi][k]*t)))}return result}
function srgbToLinear255(v){const x=clamp(v,0,255)/255;return (x<=.04045?x/12.92:Math.pow((x+.055)/1.055,2.4))*255}
function linear255ToSrgb(v){const x=clamp(v,0,255)/255;const s=x<=.0031308?x*12.92:1.055*Math.pow(x,1/2.4)-.055;return clamp(s*255,0,255)}
function rgbToOklab(r,g,b){
 const lr=srgbToLinear255(r)/255,lg=srgbToLinear255(g)/255,lb=srgbToLinear255(b)/255;
 const l=Math.cbrt(.4122214708*lr+.5363325363*lg+.0514459929*lb);
 const m=Math.cbrt(.2119034982*lr+.6806995451*lg+.1073969566*lb);
 const s=Math.cbrt(.0883024619*lr+.2817188376*lg+.6299787005*lb);
 return [.2104542553*l+.7936177850*m-.0040720468*s,1.9779984951*l-2.4285922050*m+.4505937099*s,.0259040371*l+.7827717662*m-.8086757660*s];
}
function nearestIndex(r,g,b,cs,lab){
 let best=0,dist=Infinity;
 if(lab){const p=rgbToOklab(r,g,b);for(let k=0;k<cs.length;k++){const c=lab[k],d=(p[0]-c[0])**2+(p[1]-c[1])**2+(p[2]-c[2])**2;if(d<dist){dist=d;best=k}}}
 else for(let k=0;k<cs.length;k++){const c=cs[k],d=(r-c[0])**2+(g-c[1])**2+(b-c[2])**2;if(d<dist){dist=d;best=k}}
 return best;
}
function nearest(r,g,b,cs,lab){return cs[nearestIndex(r,g,b,cs,lab)]}
function diffusionDither(d,w,h,cs,cfg,alg){
 const linear=!!cfg.linearDiffusion,lab=cfg.colorMatch==="oklab"?cs.map(c=>rgbToOklab(c[0],c[1],c[2])):null;
 const workCs=linear?cs.map(c=>[srgbToLinear255(c[0]),srgbToLinear255(c[1]),srgbToLinear255(c[2])]):cs;
 if(linear)for(let q=0;q<d.length;q+=4){d[q]=srgbToLinear255(d[q]);d[q+1]=srgbToLinear255(d[q+1]);d[q+2]=srgbToLinear255(d[q+2])}
 const pickIndex=(r,g,b)=>{
  if(!lab)return nearestIndex(r,g,b,workCs);
  const rr=linear?linear255ToSrgb(r):r,gg=linear?linear255ToSrgb(g):g,bb=linear?linear255ToSrgb(b):b;
  const p=rgbToOklab(rr,gg,bb);let best=0,dist=Infinity;
  for(let k=0;k<lab.length;k++){const c=lab[k],dd=(p[0]-c[0])**2+(p[1]-c[1])**2+(p[2]-c[2])**2;if(dd<dist){dist=dd;best=k}}
  return best;
 };
 const variable=alg==="ostromoukhov",kernel=variable?null:diffusionKernels[alg];
 for(let y=0;y<h;y++){
  const reverse=!!cfg.serpentine&&y%2===1,start=reverse?w-1:0,stop=reverse?-1:w,inc=reverse?-1:1;
  for(let x=start;x!==stop;x+=inc){
   const i=(y*w+x)*4,old=[d[i],d[i+1],d[i+2]],idx=pickIndex(old[0],old[1],old[2]),co=workCs[idx],out=cs[idx];
   d[i]=out[0];d[i+1]=out[1];d[i+2]=out[2];
   const er=[old[0]-co[0],old[1]-co[1],old[2]-co[2]];
   let taps=kernel;
   if(variable){
    const t=clamp(lumin(old[0],old[1],old[2])/255,0,1);
    const wR=.22+.34*(1-t),wDL=.08+.28*t,wD=.28-.08*t,wDR=Math.max(0,1-wR-wDL-wD);
    taps=[[1,0,wR],[-1,1,wDL],[0,1,wD],[1,1,wDR]];
   }
   for(const [baseDx,dy,f] of taps){const dx=reverse?-baseDx:baseDx,xx=x+dx,yy=y+dy;if(xx<0||xx>=w||yy<0||yy>=h||!f)continue;const j=(yy*w+xx)*4;d[j]=clamp(d[j]+er[0]*f,0,255);d[j+1]=clamp(d[j+1]+er[1]*f,0,255);d[j+2]=clamp(d[j+2]+er[2]*f,0,255)}
  }
 }
}
function riemersmaDither(d,w,h,cs){
 let size=1;while(size<w||size<h)size*=2;
 const total=size*size,fr=new Float32Array(16),fg=new Float32Array(16),fb=new Float32Array(16);
 for(let idx=0;idx<total;idx++){
  let t=idx,x=0,y=0;
  for(let s=1;s<size;s*=2){const rx=1&(t/2),ry=1&(t^rx);if(ry===0){if(rx===1){x=s-1-x;y=s-1-y}const swap=x;x=y;y=swap}x+=s*rx;y+=s*ry;t=Math.floor(t/4)}
  if(x>=w||y>=h)continue;
  const i=(y*w+x)*4,r=clamp(d[i]+fr[0],0,255),g=clamp(d[i+1]+fg[0],0,255),b=clamp(d[i+2]+fb[0],0,255),co=nearest(r,g,b,cs);
  d[i]=co[0];d[i+1]=co[1];d[i+2]=co[2];
  const er=r-co[0],eg=g-co[1],eb=b-co[2];let weight=.5;
  for(let k=0;k<15;k++){fr[k]=fr[k+1]+er*weight;fg[k]=fg[k+1]+eg*weight;fb[k]=fb[k+1]+eb*weight;weight*=.5}
  fr[15]=er*weight;fg[15]=eg*weight;fb[15]=eb*weight;
 }
}
function yliluomaDither(d,w,h,cs,mode){
 const key=cs.map(c=>c.join(",")).join(";")+"|"+mode;
 const cache=yliluomaDither.cache||(yliluomaDither.cache=new Map());
 let table=cache.get(key);
 const BINS=16,TOTAL=BINS*BINS*BINS;
 if(!table){
  table=new Uint8Array(TOTAL*5);
  const n=cs.length,dist2=(a,b)=>(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;
  for(let br=0;br<BINS;br++)for(let bg=0;bg<BINS;bg++)for(let bb=0;bb<BINS;bb++){
   const bin=(br<<8)|(bg<<4)|bb,off=bin*5,p=[br*16+8,bg*16+8,bb*16+8];
   let cand;
   if(mode==="yliluoma2"&&n>3)cand=cs.map((c,i)=>({i,d:dist2(c,p)})).sort((a,b)=>a.d-b.d).slice(0,5).map(c=>c.i);
   else cand=cs.map((c,i)=>i);
   let bestErr=Infinity,b1=0,b2=n>1?1:0,b3=255,w1=1,w2=0;
   const testPair=(i,j)=>{const A=cs[i],B=cs[j],vx=B[0]-A[0],vy=B[1]-A[1],vz=B[2]-A[2],den=vx*vx+vy*vy+vz*vz;let t=den?((p[0]-A[0])*vx+(p[1]-A[1])*vy+(p[2]-A[2])*vz)/den:0;t=clamp(t,0,1);const mx=A[0]+vx*t,my=A[1]+vy*t,mz=A[2]+vz*t,err=(p[0]-mx)**2+(p[1]-my)**2+(p[2]-mz)**2;if(err<bestErr){bestErr=err;b1=i;b2=j;b3=255;w1=1-t;w2=0}};
   for(let a=0;a<cand.length;a++)for(let b=a+1;b<cand.length;b++)testPair(cand[a],cand[b]);
   if(mode==="yliluoma2"&&cand.length>=3)for(let a=0;a<cand.length;a++)for(let b=a+1;b<cand.length;b++)for(let c=b+1;c<cand.length;c++){
    const i=cand[a],j=cand[b],k=cand[c],A=cs[i],B=cs[j],C=cs[k],v0x=B[0]-A[0],v0y=B[1]-A[1],v0z=B[2]-A[2],v1x=C[0]-A[0],v1y=C[1]-A[1],v1z=C[2]-A[2],v2x=p[0]-A[0],v2y=p[1]-A[1],v2z=p[2]-A[2];
    const d00=v0x*v0x+v0y*v0y+v0z*v0z,d01=v0x*v1x+v0y*v1y+v0z*v1z,d11=v1x*v1x+v1y*v1y+v1z*v1z,e0=v0x*v2x+v0y*v2y+v0z*v2z,e1=v1x*v2x+v1y*v2y+v1z*v2z,det=d00*d11-d01*d01;
    if(det<1e-6)continue;
    let u=(e0*d11-e1*d01)/det,v=(e1*d00-e0*d01)/det;
    if(u<-.001||v<-.001||u+v>1.001)continue;
    u=clamp(u,0,1);v=clamp(v,0,1-u);const wA=1-u-v,mx=A[0]+v0x*u+v1x*v,my=A[1]+v0y*u+v1y*v,mz=A[2]+v0z*u+v1z*v,err=(p[0]-mx)**2+(p[1]-my)**2+(p[2]-mz)**2;
    if(err<bestErr){bestErr=err;b1=i;b2=j;b3=k;w1=wA;w2=u}
   }
   table[off]=b1;table[off+1]=b2;table[off+2]=b3;table[off+3]=Math.round(clamp(w1,0,1)*255);table[off+4]=b3===255?255:Math.round(clamp(w1+w2,0,1)*255);
  }
  if(cache.size>12)cache.clear();
  cache.set(key,table);
 }
 const n=cs.length,matrix=mode==="yliluoma2"?8:4;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=(y*w+x)*4,bin=((d[i]>>4)<<8)|((d[i+1]>>4)<<4)|(d[i+2]>>4),off=bin*5,t=getBayer(matrix,x,y);
  let ci=table[off];
  if(t>=table[off+3]/255){ci=table[off+1];if(table[off+2]!==255&&t>=table[off+4]/255)ci=table[off+2]}
  const co=cs[Math.min(n-1,ci)];d[i]=co[0];d[i+1]=co[1];d[i+2]=co[2];
 }
}
const bayerMatrixCache=new Map();
function getBayer(n,x,y){let m=bayerMatrixCache.get(n);if(!m){m=[[0]];while(m.length<n){const a=m,nn=a.length,next=Array.from({length:nn*2},()=>Array(nn*2).fill(0));for(let yy=0;yy<nn;yy++)for(let xx=0;xx<nn;xx++){const v=a[yy][xx]*4;next[yy][xx]=v;next[yy][xx+nn]=v+2;next[yy+nn][xx]=v+3;next[yy+nn][xx+nn]=v+1}m=next}bayerMatrixCache.set(n,m)}return (m[((y%n)+n)%n][((x%n)+n)%n]+.5)/(n*n)}
let blueNoiseRankTable=null;
let beehiveThresholdTable=null;
function getBeehive(x,y){
 // Precompute the deterministic 16x16 hexagonal threshold tile only once.
 if(!beehiveThresholdTable){
  const size=16,table=new Float32Array(size*size);
  for(let py=0;py<size;py++)for(let px=0;px<size;px++){
   let nearest=Infinity;
   for(let row=-2;row<=2;row++){
    const cy=4+row*8,cxOffset=(Math.abs(row)%2)*4;
    for(let col=-2;col<=2;col++){
     const cx=4+col*8+cxOffset,dx=(px-cx)*.8660254038,dy=py-cy;
     const distance=Math.max(Math.abs(dx),Math.abs(dy),Math.abs(dx+dy)*.5,Math.abs(dx-dy)*.5);
     if(distance<nearest)nearest=distance;
    }
   }
   table[py*size+px]=clamp(nearest/7.5,0,1);
  }
  beehiveThresholdTable=table;
 }
 const size=16,px=((Math.floor(x)%size)+size)%size,py=((Math.floor(y)%size)+size)%size;
 return beehiveThresholdTable[py*size+px];
}
function getBlueNoise(x,y){
 if(!blueNoiseRankTable){
  const size=16,total=size*size,ranks=new Int16Array(total);ranks.fill(-1);
  const nearestDistance=new Float64Array(total);nearestDistance.fill(Infinity);
  const dist=(a,b)=>{const ax=a%size,ay=Math.floor(a/size),bx=b%size,by=Math.floor(b/size),dx=Math.min(Math.abs(ax-bx),size-Math.abs(ax-bx)),dy=Math.min(Math.abs(ay-by),size-Math.abs(ay-by));return dx*dx+dy*dy};
  let chosen=(size/2)*size+size/2;ranks[chosen]=0;
  for(let p=0;p<total;p++)nearestDistance[p]=dist(p,chosen);
  for(let rank=1;rank<total;rank++){
   let best=-1,bestDistance=-1;
   for(let p=0;p<total;p++)if(ranks[p]<0){const jitter=(((p*1103515245+12345)>>>0)/4294967296)*1e-8,score=nearestDistance[p]+jitter;if(score>bestDistance){best=p;bestDistance=score}}
   chosen=best;ranks[chosen]=rank;
   for(let p=0;p<total;p++)if(ranks[p]<0)nearestDistance[p]=Math.min(nearestDistance[p],dist(p,chosen));
  }
  blueNoiseRankTable=ranks;
 }
 const ix=((Math.floor(y)%16+16)%16)*16+((Math.floor(x)%16+16)%16);
 return (blueNoiseRankTable[ix]+.5)/256;
}
let blueNoise64Table=null;
function getBlueNoise64(x,y){
 if(!blueNoise64Table){const raw=atob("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");blueNoise64Table=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)blueNoise64Table[i]=raw.charCodeAt(i)}
 return (blueNoise64Table[(((Math.floor(y)%64)+64)%64)*64+(((Math.floor(x)%64)+64)%64)]+.5)/256;
}
const diffusionKernels={
floyd:[[1,0,7/16],[-1,1,3/16],[0,1,5/16],[1,1,1/16]],atkinson:[[1,0,1/8],[2,0,1/8],[-1,1,1/8],[0,1,1/8],[1,1,1/8],[0,2,1/8]],
jarvis:[[1,0,7/48],[2,0,5/48],[-2,1,3/48],[-1,1,5/48],[0,1,7/48],[1,1,5/48],[2,1,3/48],[-2,2,1/48],[-1,2,3/48],[0,2,5/48],[1,2,3/48],[2,2,1/48]],
stucki:[[1,0,8/42],[2,0,4/42],[-2,1,2/42],[-1,1,4/42],[0,1,8/42],[1,1,4/42],[2,1,2/42],[-2,2,1/42],[-1,2,2/42],[0,2,4/42],[1,2,2/42],[2,2,1/42]],
burkes:[[1,0,8/32],[2,0,4/32],[-2,1,2/32],[-1,1,4/32],[0,1,8/32],[1,1,4/32],[2,1,2/32]],
sierra:[[1,0,5/32],[2,0,3/32],[-2,1,2/32],[-1,1,4/32],[0,1,5/32],[1,1,4/32],[2,1,2/32],[-1,2,2/32],[0,2,3/32],[1,2,2/32]],
sierra2:[[1,0,4/16],[2,0,3/16],[-2,1,1/16],[-1,1,2/16],[0,1,3/16],[1,1,2/16],[2,1,1/16]],sierraLite:[[1,0,2/4],[-1,1,1/4],[0,1,1/4]],fan:[[1,0,7/16],[-1,1,1/16],[0,1,5/16],[1,1,3/16]],shiau2:[[1,0,1/2],[-1,1,1/4],[0,1,1/4]],shiau3:[[1,0,3/8],[2,0,1/8],[-1,1,1/8],[0,1,1/4],[1,1,1/8]],
stevenson:[[2,0,32/200],[3,0,12/200],[-3,1,12/200],[-1,1,26/200],[1,1,30/200],[3,1,16/200],[-2,2,12/200],[0,2,26/200],[2,2,12/200],[-3,3,5/200],[-1,3,12/200],[1,3,12/200],[3,3,5/200]],
falseFloyd:[[1,0,3/8],[0,1,3/8],[1,1,2/8]],twoRow:[[1,0,4/16],[2,0,3/16],[-2,1,1/16],[-1,1,2/16],[0,1,3/16],[1,1,2/16],[2,1,1/16]],simpleDiff:[[1,0,1/2],[0,1,1/2]]};
const patternAlgorithms=["halftone","shape","crosshatch","diagonal","waves","concentric","lines","modulation","spiral","beehive"];
const glitchAlgorithms=["glitch_jpeg","glitch_chromatic","glitch_scanlines","glitch_rows","glitch_pixels","glitch_blocks","glitch_tearing","glitch_static","glitch_bitcrush","glitch_interlace","glitch_vhs","glitch_wave","glitch_sort","glitch_mosh","glitch_color","glitch_negative","glitch_shift"];
const specialAlgorithms=["special_cmyk","special_threshold","special_posterize","special_edges","special_emboss","special_contour","special_mosaic","special_stipple","special_thermal","special_xray","special_relief","special_ditherMask","special_grainMap","special_invertBands","special_woodcut","special_outline"];

function downsample(image,cfg){const budget=cfg.qualityMode==="ultra"?8294400:cfg.qualityMode==="max"?2400000:cfg.qualityMode==="detail"?1200000:480000;let step=Math.max(Number(cfg.scale)||1,Math.sqrt(image.width*image.height/budget)),w=Math.max(1,Math.ceil(image.width/step)),h=Math.max(1,Math.ceil(image.height/step));while(w*h>budget){step*=Math.sqrt((w*h)/budget)*1.01;w=Math.max(1,Math.ceil(image.width/step));h=Math.max(1,Math.ceil(image.height/step))}const c=document.createElement("canvas");c.width=w;c.height=h;const x=c.getContext("2d",{willReadFrequently:true});if(cfg.blur)x.filter="blur("+cfg.blur+"px)";x.drawImage(image,0,0,w,h);x.filter="none";const im=x.getImageData(0,0,w,h),d=im.data;for(let i=0;i<d.length;i+=4)for(let j=0;j<3;j++){let v=clamp((d[i+j]-128)*cfg.contrast/100+128+cfg.brightness+Number(cfg.threshold||0)*1.25,0,255)/255;v=Math.pow(v,Math.pow(2,(50-clamp(Number(cfg.midtones??50),0,100))/50));const hi=(Number(cfg.highlights??50)-50)/50;v=clamp(v+hi*Math.max(0,v-.5)*Math.max(0,v-.5)*1.4,0,1);if(cfg.invert)v=1-v;d[i+j]=Math.round(v*255)}return {w,h,step,im,d}}
function applyEffects(c,cfg,step){const order=[...(cfg.effectOrder||Object.keys(cfg.effectStrength||{}))];for(const k of Object.keys(cfg.effectStrength||{}))if(!order.includes(k))order.push(k);for(const key of order){if(!(cfg.effects||[]).includes(key))continue;const a=clamp(Number((cfg.effectStrength||{})[key]??50),0,100)/100;if(a)applyEffectLayer(c,key,a,step,cfg)}}
function applyEffectsBounded(image,cfg,step){const activeEffects=(Array.isArray(cfg.effects)?cfg.effects:[]).some(key=>clamp(Number((cfg.effectStrength||{})[key]??50),0,100)>0);if(!activeEffects)return;const budget=cfg.qualityMode==="ultra"?8294400:cfg.qualityMode==="max"?2400000:cfg.qualityMode==="detail"?1200000:480000;let factor=Math.max(1,Math.sqrt(image.width*image.height/budget)),w=Math.max(1,Math.ceil(image.width/factor)),h=Math.max(1,Math.ceil(image.height/factor));while(w*h>budget){factor*=Math.sqrt((w*h)/budget)*1.01;w=Math.max(1,Math.ceil(image.width/factor));h=Math.max(1,Math.ceil(image.height/factor))}if(factor<=1){applyEffects(image,cfg,step);return}const work=document.createElement("canvas");work.width=w;work.height=h;const wx=work.getContext("2d",{willReadFrequently:true});wx.imageSmoothingEnabled=false;wx.drawImage(image,0,0,w,h);applyEffects(work,cfg,Math.max(1,step/factor));const ctx=image.getContext("2d");ctx.clearRect(0,0,image.width,image.height);ctx.imageSmoothingEnabled=false;ctx.drawImage(work,0,0,image.width,image.height)}
function applyEffectLayer(c,key,a,step,cfg={}){
 const x=c.getContext("2d"),w=c.width,h=c.height;
 const defaults={scanlines:[50,25],glow:[50,25],chromatic:[50,0],vignette:[45,55],noise:[25,0],epsilon:[25,50],jpeg:[50,50],lick:[50,35],stress:[50,35],modlines:[50,50],ripple:[55,35],crtBend:[45,40]}[key]||[50,50];
 const params=cfg.effectParams&&cfg.effectParams[key]||{};
 const p1=clamp(Number(params.a??defaults[0])/100,0,1),p2=clamp(Number(params.b??defaults[1])/100,0,1);
 if(key==="chromatic"){
  const im=x.getImageData(0,0,w,h),d=im.data,s=new Uint8ClampedArray(d);
  const angle=p2*Math.PI,sh=Math.max(1,Math.round(step*a*(.25+p1*1.6))),dx=Math.cos(angle)*sh,dy=Math.sin(angle)*sh;
  for(let y=0;y<h;y++)for(let xx=0;xx<w;xx++){
   const i=(y*w+xx)*4;
   const lx=clamp(Math.round(xx-dx),0,w-1),ly=clamp(Math.round(y-dy),0,h-1),rx=clamp(Math.round(xx+dx),0,w-1),ry=clamp(Math.round(y+dy),0,h-1);
   d[i]=s[(ly*w+lx)*4];d[i+2]=s[(ry*w+rx)*4+2];
  }
  x.putImageData(im,0,0);return;
 }
 if(key==="glow"||key==="epsilon"){
  const t=document.createElement("canvas");t.width=w;t.height=h;t.getContext("2d").drawImage(c,0,0);
  const radiusP=key==="epsilon"?p2:p1,thresholdP=key==="epsilon"?p1:p2,threshold=.05+thresholdP*.5;
  const q=t.getContext("2d",{willReadFrequently:true}),im=q.getImageData(0,0,w,h),d=im.data;
  for(let i=0;i<d.length;i+=4){
   const l=(d[i]*.2126+d[i+1]*.7152+d[i+2]*.0722)/255;
   const mask=key==="epsilon"?clamp((l-threshold)*3.2,0,1):clamp((l-threshold)*2.4+.28,0,1);
   d[i+3]=Math.round(d[i+3]*mask);
  }
  q.putImageData(im,0,0);
  x.save();x.globalCompositeOperation="screen";x.globalAlpha=(key==="epsilon"?.7:.5)*a;
  x.filter="blur("+Math.max(1,step*(key==="epsilon"?2:1.2)*a*(.35+radiusP*1.3))+"px)";
  x.drawImage(t,0,0);x.restore();x.filter="none";return;
 }
 if(key==="scanlines"||key==="modlines"){
  x.save();x.globalAlpha=(key==="scanlines"?.34:.45)*a;x.fillStyle="#030403";
  const gap=Math.max(2,Math.round(step*(key==="modlines"?.65:.9)*(.45+p1*1.1)));
  const thickness=key==="modlines"?Math.max(1,gap*.16):Math.max(1,gap*(.08+p2*.5));
  const offset=Number.isFinite(Number(cfg.temporalPhase))?Math.floor((((Number(cfg.temporalPhase)*2)%1)+1)%1*gap):0;
  const amplitude=key==="modlines"?step*a*(.15+p2*1.7):0;
  for(let y=-offset;y<h;y+=gap){
   const wave=key==="modlines"?Math.sin((y+offset)/Math.max(4,step*3))*amplitude:0;
   x.fillRect(0,y+wave,w,thickness);
  }
  x.restore();return;
 }
 if(key==="vignette"){
  const g=x.createRadialGradient(w/2,h/2,Math.min(w,h)*(.05+p1*.3),w/2,h/2,Math.max(w,h)*(.35+p2*.72));
  g.addColorStop(0,"rgba(0,0,0,0)");g.addColorStop(1,"rgba(0,0,0,"+(.9*a)+")");
  x.fillStyle=g;x.fillRect(0,0,w,h);return;
 }
 if(key==="noise"){
  const im=x.getImageData(0,0,w,h),d=im.data,grain=1+Math.floor(clamp(p1,0,.999)*3);
  const chromaAmount=34*a*p2;
  let seed=Number(cfg.temporalSeed);const hasSeed=Number.isFinite(seed);
  const random=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)/4294967296};
  for(let by=0;by<h;by+=grain)for(let bx=0;bx<w;bx+=grain){
   const n=((hasSeed?random():Math.random())-.5)*34*a,bxEnd=Math.min(w,bx+grain),byEnd=Math.min(h,by+grain);
   for(let y=by;y<byEnd;y++)for(let xx=bx;xx<bxEnd;xx++){
    const i=(y*w+xx)*4;
    for(let k=0;k<3;k++)d[i+k]=clamp(d[i+k]+n+(p2>0?(random()-.5)*chromaAmount:0),0,255);
   }
  }
  x.putImageData(im,0,0);return;
 }
 if(key==="jpeg"){
  const t=document.createElement("canvas"),q=Math.max(2,Math.round(step*(.45+p1*1.3+a*1.2)));
  t.width=Math.max(1,w/q|0);t.height=Math.max(1,h/q|0);t.getContext("2d").drawImage(c,0,0,t.width,t.height);
  x.save();x.globalAlpha=clamp(.4+p2*.8,0,1)*a;x.imageSmoothingEnabled=false;x.drawImage(t,0,0,w,h);x.restore();return;
 }
 if(key==="stress"){
  const im=x.getImageData(0,0,w,h),d=im.data,source=new Uint8ClampedArray(d);
  const row=Math.max(2,Math.round(step*(.35+p2*.9))),amplitude=step*3*a*(.2+p1*1.8);
  for(let y0=0;y0<h;y0+=row){
   const sh=Math.round(Math.sin(y0*.13*(.4+p2*1.4))*amplitude);
   if(!sh)continue;
   const yEnd=Math.min(h,y0+row);
   for(let y=y0;y<yEnd;y++){
    const start=y*w*4;
    if(sh>=w||sh<=-w){d.fill(0,start,start+w*4);continue}
    if(sh>0){
     d.set(source.subarray(start,start+(w-sh)*4),start+sh*4);
     d.fill(0,start,start+sh*4);
    }else{
     const k=-sh;
     d.set(source.subarray(start+k*4,start+w*4),start);
     d.fill(0,start+(w-k)*4,start+w*4);
    }
   }
  }
  x.putImageData(im,0,0);return;
 }
 if(key==="lick"){
  const t=document.createElement("canvas");t.width=w;t.height=h;t.getContext("2d").drawImage(c,0,0);
  const q=t.getContext("2d",{willReadFrequently:true}),pixels=q.getImageData(0,0,w,h).data;
  x.save();x.globalAlpha=.5*a;x.lineCap="round";
  const stride=Math.max(4,Math.round(step*(.3+p1*2.4))),length=stride*(.4+p1*.7),width=Math.max(1,stride*(.08+p2*.5));
  for(let y=0;y<h;y+=stride)for(let xx=0;xx<w;xx+=stride){
   const i=(y*w+xx)*4;x.strokeStyle="rgb("+pixels[i]+","+pixels[i+1]+","+pixels[i+2]+")";x.lineWidth=width;
   x.beginPath();x.moveTo(xx,y);x.lineTo(xx+length,y+stride*.25);x.stroke();
  }
  x.restore();return;
 }
 if(key==="ripple"){
  const im=x.getImageData(0,0,w,h),d=im.data,source=new Uint8ClampedArray(d);
  const amplitude=step*a*(.4+p1*2.8),period=Math.max(4,step*(3.2-p2*2));
  const phase=Number.isFinite(Number(cfg.temporalPhase))?Number(cfg.temporalPhase)*Math.PI*2:0;
  for(let y=0;y<h;y++){
   const sh=Math.round(Math.sin(y/period*Math.PI*2+phase)*amplitude);
   if(!sh)continue;
   const start=y*w*4;
   if(sh>=w||sh<=-w){d.fill(0,start,start+w*4);continue}
   if(sh>0){
    d.set(source.subarray(start,start+(w-sh)*4),start+sh*4);
    d.fill(0,start,start+sh*4);
   }else{
    const k=-sh;
    d.set(source.subarray(start+k*4,start+w*4),start);
    d.fill(0,start+(w-k)*4,start+w*4);
   }
  }
  x.putImageData(im,0,0);return;
 }
 if(key==="crtBend"){
  const t=document.createElement("canvas");t.width=w;t.height=h;t.getContext("2d").drawImage(c,0,0);
  const q=t.getContext("2d",{willReadFrequently:true}),src=new Uint8Array(q.getImageData(0,0,w,h).data);
  const bend=p1*a*.42,vignette=p2*a,outImage=x.createImageData(w,h),out=outImage.data;
  for(let y=0;y<h;y++)for(let xx=0;xx<w;xx++){
   const nx=(xx+.5)/w*2-1,ny=(y+.5)/h*2-1,r2=nx*nx+ny*ny,scale=1+bend*r2;
   const sx=Math.round(((nx*scale+1)/2)*w-.5),sy=Math.round(((ny*scale+1)/2)*h-.5),i=(y*w+xx)*4;
   if(sx<0||sx>=w||sy<0||sy>=h){out[i+3]=0;continue}
   const j=(sy*w+sx)*4,shade=1-vignette*clamp((r2-.35)*.9,0,1);
   out[i]=src[j]*shade;out[i+1]=src[j+1]*shade;out[i+2]=src[j+2]*shade;out[i+3]=src[j+3];
  }
  x.putImageData(outImage,0,0);return;
 }
}
function drawShapeGlyph(x,shape,size,step){
 const r=Math.max(.5,size/2);
 x.beginPath();
 if(shape==="circle"){x.arc(0,0,r,0,Math.PI*2);x.fill();return}
 if(shape==="square")x.rect(-r,-r,size,size);
 else if(shape==="diamond"){x.moveTo(0,-r);x.lineTo(r,0);x.lineTo(0,r);x.lineTo(-r,0);x.closePath()}
 else if(shape==="triangle"){x.moveTo(0,-r);x.lineTo(r,r);x.lineTo(-r,r);x.closePath()}
 else if(shape==="line")x.rect(-step/2,-Math.max(1,size*.1),step,Math.max(1,size*.2));
 else if(shape==="hexagon"){for(let i=0;i<6;i++){const a=-Math.PI/2+i*Math.PI/3,px=Math.cos(a)*r,py=Math.sin(a)*r;if(i===0)x.moveTo(px,py);else x.lineTo(px,py)}x.closePath()}
 else if(shape==="star"){for(let i=0;i<10;i++){const a=-Math.PI/2+i*Math.PI/5,rad=i%2?r*.43:r,px=Math.cos(a)*rad,py=Math.sin(a)*rad;if(i===0)x.moveTo(px,py);else x.lineTo(px,py)}x.closePath()}
 else if(shape==="ring"){x.arc(0,0,r,0,Math.PI*2);x.lineWidth=Math.max(1,size*.14);x.stroke();return}
 else if(shape==="chevron"){x.moveTo(-r,-r*.55);x.lineTo(0,0);x.lineTo(r,-r*.55);x.lineTo(r,r*.1);x.lineTo(0,r*.7);x.lineTo(-r,r*.1);x.closePath()}
 else{x.rect(-size*.11,-r,size*.22,size);x.rect(-r,-size*.11,size,size*.22)}
 x.fill()
}
function raster(image,cfg){let customPath=null;if(cfg.customShapePath)try{customPath=new Path2D(cfg.customShapePath)}catch(e){}const shapeThresholds=(Array.isArray(cfg.shapeThresholds)?cfg.shapeThresholds:[25,50,75]).map(v=>clamp(Number(v)||0,0,100)).sort((a,b)=>a-b);const customBandShapes=(cfg.shapeBands||[]).map(b=>{if(!b?.customPath)return null;try{return {path:new Path2D(b.customPath),viewBox:b.customViewBox}}catch(e){return null}});let p=downsample(image,cfg),{w,h,step,im,d}=p,cs=colors(),n=cs.length,alg=cfg.algorithm;
if(alg==="ostromoukhov"||diffusionKernels[alg])diffusionDither(d,w,h,cs,cfg,alg);
else if(alg==="riemersma")riemersmaDither(d,w,h,cs);
else if(alg==="yliluoma1"||alg==="yliluoma2")yliluomaDither(d,w,h,cs,alg);
else if(["bayer2","bayer4","bayer8","bayer16","bayer32","blueNoise","blueNoise64","clustered4","clustered8","beehive","pixel"].includes(alg)){
 // Ordered dithering keeps hue on chromatic palettes: perturb RGB together, then find the nearest palette colour in 3D.
 // Neutral (black/white/grey) palettes keep the classic luminance ladder to avoid coloured noise.
 const size=alg==="bayer2"?2:alg==="bayer8"||alg==="clustered8"?8:alg==="bayer16"||alg==="blueNoise"||alg==="beehive"?16:alg==="bayer32"?32:4;
 const chromaticPalette=n>2&&cs.some(c=>Math.max(c[0],c[1],c[2])-Math.min(c[0],c[1],c[2])>24);
 const lab=cfg.colorMatch==="oklab"?cs.map(c=>rgbToOklab(c[0],c[1],c[2])):null;
 const spread=255/Math.max(1,n-1)*.9;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=(y*w+x)*4;
  let t=alg==="blueNoise"?getBlueNoise(x,y):alg==="blueNoise64"?getBlueNoise64(x,y):alg==="beehive"?getBeehive(x,y):getBayer(size,x,y);
  if(alg.startsWith("clustered")){const mid=size/2-.5;t=clamp(1-Math.hypot(x%size-mid,y%size-mid)/(size*.72),0,1)}
  else if(alg==="pixel")t=.5;
  if(chromaticPalette){
   const offset=alg==="pixel"?0:(t-.5)*spread;
   const co=nearest(clamp(d[i]+offset,0,255),clamp(d[i+1]+offset,0,255),clamp(d[i+2]+offset,0,255),cs,lab);
   d[i]=co[0];d[i+1]=co[1];d[i+2]=co[2];
  }else{
   let v=clamp(lumin(d[i],d[i+1],d[i+2])/255,0,1);v=clamp(v+(t-.5)/(n-1||1),0,1);
   const co=cs[Math.round(v*(n-1))];d[i]=co[0];d[i+1]=co[1];d[i+2]=co[2];
  }
 }
}im.data.set(d);let low=document.createElement("canvas");low.width=w;low.height=h;low.getContext("2d").putImageData(im,0,0);let c=document.createElement("canvas");c.width=image.width;c.height=image.height;let x=c.getContext("2d");x.imageSmoothingEnabled=false;
if(patternAlgorithms.includes(alg)){let dark=cs[0],light=cs[cs.length-1];x.fillStyle="rgb("+dark.join(",")+")";x.fillRect(0,0,c.width,c.height);for(let y=0;y<h;y++)for(let xx=0;xx<w;xx++){
 let i=(y*w+xx)*4,v=clamp(lumin(d[i],d[i+1],d[i+2])/255+cfg.threshold/255,0,1),markScale=clamp(Number(cfg.markScale??100),20,180)/100;
 let cx=xx*step+step/2+(alg==="beehive"&&y%2?step/2:0),cy=y*step+step/2;
 if(alg==="halftone"||alg==="beehive"){
  const angle=clamp(Number(cfg.patternAngle??45),0,180)*Math.PI/180,dx=cx-c.width/2,dy=cy-c.height/2;
  if(angle){const cos=Math.cos(angle),sin=Math.sin(angle);cx=c.width/2+dx*cos-dy*sin;cy=c.height/2+dx*sin+dy*cos}
  const sampleX=Math.round((cx-step/2)/step),sampleY=Math.round((cy-step/2)/step);
  if(sampleX<0||sampleX>=w||sampleY<0||sampleY>=h)continue;
  i=(sampleY*w+sampleX)*4;v=clamp(lumin(d[i],d[i+1],d[i+2])/255+cfg.threshold/255,0,1);
 }
 if(v<.03)continue;
 let sz=step*(alg==="halftone"||alg==="beehive"?v:Math.max(.06,v))*(1-cfg.jitter/100+cfg.jitter/100*(((xx*17+y*13)%11)/10))*markScale;
 x.fillStyle="rgb("+light.join(",")+")";x.beginPath();let sh=alg==="halftone"?(cfg.patternShape||"circle"):alg==="beehive"?"hexagon":cfg.shape;
if(alg==="shape"){const bi=v*100<=shapeThresholds[0]?0:v*100<=shapeThresholds[1]?1:v*100<=shapeThresholds[2]?2:3,band=(cfg.shapeBands||def.shapeBands)[bi]||{};sh=band.shape||sh;sz*=clamp((Number(band.size)||100)/100,.2,1.8);x.fillStyle=band.color||"rgb("+light.join(",")+")";if(cfg.shapeDistribution==="radial")sz*=clamp(.5+Math.hypot(cx-c.width/2,cy-c.height/2)/Math.max(c.width,c.height),.5,1.3);else if(cfg.shapeDistribution==="horizontal")sz*=.55+.8*cy/c.height;else if(cfg.shapeDistribution==="vertical")sz*=.55+.8*cx/c.width;else if(cfg.shapeDistribution==="random")sz*=.7+(((xx*31+y*13)%17)/30);else if(cfg.shapeDistribution==="wave")sz*=.62+.38*(.5+.5*Math.sin((cx+cy)*Math.PI/Math.max(12,step*8)));else if(cfg.shapeDistribution==="edge"){const li=(y*w+Math.max(0,xx-1))*4,ri=(y*w+Math.min(w-1,xx+1))*4,edge=Math.abs(lumin(d[ri],d[ri+1],d[ri+2])-lumin(d[li],d[li+1],d[li+2]))/255;sz*=.55+Math.min(1.1,edge*4)}x.save();x.translate(cx,cy);x.rotate(((Number(cfg.shapeRotation)||0)+(Number(band.rotation)||0))*Math.PI/180);const custom=customBandShapes[bi]||(customPath?{path:customPath,viewBox:cfg.customShapeViewBox}:null);if(sh==="custom"&&custom){const raw=custom.viewBox,vb=Array.isArray(raw)&&raw.length===4&&raw[2]>0&&raw[3]>0?raw:[0,0,100,100];x.scale(sz/vb[2],sz/vb[3]);x.translate(-vb[0]-vb[2]/2,-vb[1]-vb[3]/2);x.fill(custom.path);x.restore();continue}drawShapeGlyph(x,sh,sz,step);x.restore();continue}
if(alg==="spiral"){x.save();x.translate(cx,cy);x.rotate((Number(cfg.patternAngle??45)||0)*Math.PI/180);x.strokeStyle="rgb("+light.join(",")+")";x.lineWidth=Math.max(.45,step*(.035+v*.045));x.beginPath();const turns=1.2+v*2.2,segments=30;for(let k=0;k<=segments;k++){const t=k/segments,rad=step*.46*t*(.2+v*.8),ang=t*turns*Math.PI*2;if(k===0)x.moveTo(Math.cos(ang)*rad,Math.sin(ang)*rad);else x.lineTo(Math.cos(ang)*rad,Math.sin(ang)*rad)}x.stroke();x.restore();continue}
if(alg==="crosshatch"||alg==="diagonal"){x.strokeStyle="rgb("+light.join(",")+")";x.lineWidth=Math.max(.5,step*.07);x.save();x.translate(cx,cy);x.rotate((Number(cfg.patternAngle??45)||0)*Math.PI/180);const count=Math.max(1,Math.round(v*5));for(let j=0;j<count;j++){const off=(j-(count-1)/2)*step/(count+1);x.beginPath();x.moveTo(-step*.55,off);x.lineTo(step*.55,off);x.stroke()}if(alg==="crosshatch"&&v>.55){x.rotate(Math.PI/2);for(let j=0;j<Math.ceil(v*3);j++){let off=(j-(Math.ceil(v*3)-1)/2)*step/4;x.beginPath();x.moveTo(-step*.55,off);x.lineTo(step*.55,off);x.stroke()}}x.restore();continue}
if(alg==="waves"||alg==="modulation"){x.strokeStyle="rgb("+light.join(",")+")";x.lineWidth=Math.max(.5,step*(.06+v*.17));x.beginPath();for(let k=0;k<=8;k++){let px=xx*step+k*step/8,py=cy+Math.sin(k*Math.PI/2+v*4+(Number(cfg.patternAngle)||0)*Math.PI/180)*step*(.12+(1-v)*.2);if(k===0)x.moveTo(px,py);else x.lineTo(px,py)}x.stroke();if(alg==="modulation"&&v>.35){x.beginPath();x.moveTo(xx*step,cy+step*.28);x.lineTo((xx+1)*step,cy+step*.28);x.stroke()}continue}
if(alg==="concentric"){x.strokeStyle="rgb("+light.join(",")+")";x.lineWidth=Math.max(.5,step*.06);for(let r=step*.13;r<step*.52;r+=Math.max(1,step/7)){x.beginPath();x.arc(cx,cy,r*(.45+v*.6),0,Math.PI*2);x.stroke()}continue}
if(alg==="lines"){x.fillStyle="rgb("+light.join(",")+")";x.fillRect(xx*step,cy-sz/2,step,Math.max(1,sz));continue}
if((alg==="halftone"||alg==="beehive")&&v<.03)continue;if(alg==="halftone"||alg==="beehive")sz=step*v*markScale;
x.save();x.translate(cx,cy);x.rotate((Number(cfg.patternAngle)||0)*Math.PI/180);drawShapeGlyph(x,sh,sz,step);x.restore()}}
else{}if(patternAlgorithms.includes(alg)){if((cfg.effects||[]).length){const post=document.createElement("canvas");post.width=w;post.height=h;const px=post.getContext("2d",{willReadFrequently:true});px.imageSmoothingEnabled=false;px.drawImage(c,0,0,w,h);applyEffects(post,cfg,1);x.clearRect(0,0,c.width,c.height);x.imageSmoothingEnabled=false;x.drawImage(post,0,0,c.width,c.height)}}else{if(specialAlgorithms.includes(alg))applySpecial(low,alg,1);if(glitchAlgorithms.includes(alg))applyGlitch(low,alg,1,cfg);applyEffects(low,cfg,1);x.drawImage(low,0,0,c.width,c.height)}return c}
function rasterBase(image,cfg){
 let current=raster(image,{...cfg,effects:[],algorithmLayers:[]});
 const layers=(cfg.algorithmLayers||[]).filter(layer=>layer&&layer.enabled!==false&&Number(layer.opacity)>0).slice(0,4);
 for(const layer of layers){
  const rendered=raster(current,{...cfg,algorithm:layer.algorithm,effects:[],algorithmLayers:[]});
  const ctx=current.getContext("2d");ctx.save();
  ctx.globalAlpha=clamp(Number(layer.opacity)||0,0,100)/100;
  ctx.globalCompositeOperation=({"normal":"source-over","multiply":"multiply","screen":"screen","overlay":"overlay","darken":"darken","lighten":"lighten","difference":"difference"})[layer.blend]||"source-over";
  ctx.drawImage(rendered,0,0);ctx.restore();
 }
 return current;
}
function finishRasterPipeline(base,image,cfg){
 let current=document.createElement("canvas");current.width=base.width;current.height=base.height;
 current.getContext("2d").drawImage(base,0,0);
 applyEffectsBounded(current,cfg,Math.max(1,Number(cfg.scale)||5));
 const smoothing=clamp(Number(cfg.smoothing??0),0,100)/100;
 if(smoothing>0){
  const softened=document.createElement("canvas");softened.width=current.width;softened.height=current.height;
  softened.getContext("2d").drawImage(current,0,0);
  const ctx=current.getContext("2d");ctx.save();ctx.globalAlpha=smoothing*.78;
  ctx.filter="blur("+Math.max(.2,Math.min(5,(Number(cfg.scale)||5)*.36*smoothing))+"px)";
  ctx.drawImage(softened,0,0);ctx.restore();ctx.filter="none";
 }
 const blend=clamp(Number(cfg.blend??100),0,100)/100;
 if(blend<1){
  const mixed=document.createElement("canvas");mixed.width=image.width;mixed.height=image.height;
  const ctx=mixed.getContext("2d");ctx.drawImage(image,0,0);ctx.globalAlpha=blend;ctx.drawImage(current,0,0);ctx.globalAlpha=1;current=mixed;
 }
 return current;
}
function rasterBaseSignature(cfg,paletteColors){
 const relevant={
  algorithm:cfg.algorithm,scale:cfg.scale,qualityMode:cfg.qualityMode,colorMatch:cfg.colorMatch,linearDiffusion:cfg.linearDiffusion,threshold:cfg.threshold,markScale:cfg.markScale,
  contrast:cfg.contrast,brightness:cfg.brightness,midtones:cfg.midtones,highlights:cfg.highlights,blur:cfg.blur,
  invert:cfg.invert,serpentine:cfg.serpentine,levels:cfg.levels,palette:cfg.colorMode==="source"?null:cfg.palette,colorMode:cfg.colorMode,
  customColors:cfg.customColors,patternAngle:cfg.patternAngle,patternShape:cfg.patternShape,depth:cfg.depth,
  jitter:cfg.jitter,shape:cfg.shape,shapeDistribution:cfg.shapeDistribution,shapeRotation:cfg.shapeRotation,
  shapeThresholds:cfg.shapeThresholds,shapeBands:cfg.shapeBands,customShapePath:cfg.customShapePath,
  customShapeViewBox:cfg.customShapeViewBox,algorithmLayers:cfg.algorithmLayers
 };
 return JSON.stringify(relevant)+"|"+JSON.stringify(paletteColors||[]);
}
function rasterPipeline(image,cfg){
 return finishRasterPipeline(rasterBase(image,cfg),image,cfg);
}
function applySpecial(c,alg,step){const x=c.getContext("2d",{willReadFrequently:true}),w=c.width,h=c.height;if(alg==="special_mosaic"){const t=document.createElement("canvas"),q=Math.max(2,Math.round(step*1.8));t.width=Math.max(1,w/q|0);t.height=Math.max(1,h/q|0);t.getContext("2d").drawImage(c,0,0,t.width,t.height);x.imageSmoothingEnabled=false;x.clearRect(0,0,w,h);x.drawImage(t,0,0,w,h);return}if(alg==="special_cmyk"){const srcCan=document.createElement("canvas");srcCan.width=w;srcCan.height=h;const sc=srcCan.getContext("2d",{willReadFrequently:true});sc.drawImage(c,0,0);const src=sc.getImageData(0,0,w,h).data,cell=Math.max(4,Math.round(step)),angles=[Math.PI/4,Math.PI/4+Math.PI/3,Math.PI/4+2*Math.PI/3,0],inks=["#00a8e0","#e6007e","#f2d400","#1d1d1b"];x.fillStyle="#f3efe5";x.fillRect(0,0,w,h);for(let y=0;y<h;y+=cell)for(let xx=0;xx<w;xx+=cell){const i=(Math.min(h-1,y+(cell>>1))*w+Math.min(w-1,xx+(cell>>1)))*4,R=src[i]/255,G=src[i+1]/255,B=src[i+2]/255,K=1-Math.max(R,G,B),vals=[(1-R-K)/(1-K||1),(1-G-K)/(1-K||1),(1-B-K)/(1-K||1),K];for(let k=0;k<4;k++){const radius=cell*.48*clamp(vals[k],0,1);x.fillStyle=inks[k];x.beginPath();x.arc(xx+cell/2+Math.cos(angles[k])*cell*.04,y+cell/2+Math.sin(angles[k])*cell*.04,radius,0,Math.PI*2);x.fill()}}return}const im=x.getImageData(0,0,w,h),d=im.data,src=new Uint8ClampedArray(d);for(let y=0;y<h;y++)for(let xx=0;xx<w;xx++){const i=(y*w+xx)*4,l=(src[i]*.2126+src[i+1]*.7152+src[i+2]*.0722)/255;let v=l;if(alg==="special_threshold")v=l>.5?1:0;else if(alg==="special_posterize")v=Math.round(l*3)/3;else if(alg==="special_invertBands")v=Math.floor(l*6)%2?1-l:l;else if(alg==="special_thermal"){const r=[[8,8,56],[44,63,159],[28,177,168],[236,215,80],[255,100,20],[255,250,220]],p=l*5,a=p|0,b=Math.min(5,a+1),t=p-a;for(let k=0;k<3;k++)d[i+k]=Math.round(r[a][k]*(1-t)+r[b][k]*t);continue}else if(alg==="special_xray"){d[i]=255*(1-l);d[i+1]=100+155*l;d[i+2]=255;continue}else if(alg==="special_grainMap")v=clamp(l+((((xx*17+y*29+(xx*y)%23)%19)-9)*5)/255,0,1);else if(["special_edges","special_contour","special_emboss","special_relief","special_woodcut","special_outline"].includes(alg)){const le=(y*w+Math.max(0,xx-1))*4,ri=(y*w+Math.min(w-1,xx+1))*4,up=(Math.max(0,y-1)*w+xx)*4,dn=(Math.min(h-1,y+1)*w+xx)*4,gx=src[ri]*.2126+src[ri+1]*.7152+src[ri+2]*.0722-(src[le]*.2126+src[le+1]*.7152+src[le+2]*.0722),gy=src[dn]*.2126+src[dn+1]*.7152+src[dn+2]*.0722-(src[up]*.2126+src[up+1]*.7152+src[up+2]*.0722),edge=clamp(Math.hypot(gx,gy)*1.7,0,255)/255;if(alg==="special_emboss"||alg==="special_relief")v=clamp(.5+(gx+gy)/255*2,0,1);else if(alg==="special_contour"){const bands=8,leftL=lumin(src[le],src[le+1],src[le+2])/255,upL=lumin(src[up],src[up+1],src[up+2])/255,band=Math.floor(l*bands),boundary=band!==Math.floor(leftL*bands)||band!==Math.floor(upL*bands);v=boundary?0:clamp((band+.5)/bands,0,1)}else if(alg==="special_edges")v=edge>.14?1:0;else if(alg==="special_outline")v=edge>.12?0:1;else if(alg==="special_woodcut")v=edge>.14?0:l;else v=edge>.16?0:l}else if(alg==="special_ditherMask")v=l+getBayer(4,xx,y)*.4>.68?1:0;else if(alg==="special_stipple")v=l>getBlueNoise(xx,y)?1:0;for(let k=0;k<3;k++)d[i+k]=Math.round(clamp(v*255+(alg==="special_emboss"||alg==="special_relief"?(k===0?12:k===2?-12:0):0),0,255))}x.putImageData(im,0,0)}
function applyGlitch(c,alg,step,cfg){const x=c.getContext("2d"),w=c.width,h=c.height,a=clamp(Number(cfg.depth??70)/100,.1,1),tmp=document.createElement("canvas");tmp.width=w;tmp.height=h;tmp.getContext("2d").drawImage(c,0,0);if(["glitch_chromatic","glitch_shift"].includes(alg)){const im=x.getImageData(0,0,w,h),d=im.data,src=new Uint8ClampedArray(d),sh=Math.max(1,Math.round(step*(1+a*3)));for(let y=0;y<h;y++)for(let xx=0;xx<w;xx++){let i=(y*w+xx)*4,l=(y*w+Math.max(0,xx-sh))*4,r=(y*w+Math.min(w-1,xx+sh))*4;d[i]=src[l];d[i+2]=src[r+2]}x.putImageData(im,0,0);return}if(["glitch_scanlines","glitch_interlace"].includes(alg)){x.save();x.globalAlpha=.45*a;x.fillStyle="#050505";for(let y=0;y<h;y+=Math.max(2,Math.round(step*.8)))x.fillRect(0,y,w,Math.max(1,step*.13));if(alg==="glitch_interlace"){x.globalAlpha=.22;x.drawImage(tmp,step,0)}x.restore();return}if(["glitch_rows","glitch_tearing","glitch_wave","glitch_mosh"].includes(alg)){x.clearRect(0,0,w,h);const row=Math.max(2,Math.round(step*(alg==="glitch_wave"?1.5:.7)));for(let y=0;y<h;y+=row){let sh=alg==="glitch_wave"?Math.sin(y/Math.max(4,step*3))*step*4*a:(((Math.floor(y/row)*17)%13)-6)*step*a*(alg==="glitch_tearing"?2:1);if(alg==="glitch_mosh"&&Math.floor(y/row)%5===0)sh*=2.8;x.drawImage(tmp,0,y,w,Math.min(row,h-y),clamp(Math.round(sh),-w*.3,w*.3),y,w,Math.min(row,h-y))}return}if(["glitch_pixels","glitch_sort"].includes(alg)){const sm=document.createElement("canvas");sm.width=Math.min(400,w);sm.height=Math.max(1,Math.round(sm.width*h/w));const q=sm.getContext("2d",{willReadFrequently:true});q.drawImage(tmp,0,0,sm.width,sm.height);const im=q.getImageData(0,0,sm.width,sm.height),d=im.data;for(let y=0;y<sm.height;y++){let start=(y*7)%Math.max(1,sm.width),len=Math.min(sm.width-start,Math.max(4,Math.round(step*(2+a*8)))),r=[];for(let xx=start;xx<start+len;xx++){let i=(y*sm.width+xx)*4;r.push([d[i],d[i+1],d[i+2],d[i+3],d[i]*.2126+d[i+1]*.7152+d[i+2]*.0722])}if(alg==="glitch_sort")r.sort((p,q)=>p[4]-q[4]);else r.reverse();r.forEach((v,k)=>{let i=(y*sm.width+start+k)*4;d[i]=v[0];d[i+1]=v[1];d[i+2]=v[2];d[i+3]=v[3]})}q.putImageData(im,0,0);x.imageSmoothingEnabled=false;x.globalAlpha=.9;x.drawImage(sm,0,0,w,h);x.globalAlpha=1;return}if(["glitch_blocks","glitch_color"].includes(alg)){x.save();x.globalAlpha=.5*a;for(let i=0;i<26;i++){let bx=(i*97)%Math.max(1,w),by=(i*53)%Math.max(1,h),bw=Math.min(w-bx,Math.max(2,step*(2+i%6))),bh=Math.min(h-by,Math.max(2,step*(1+i%4)));if(alg==="glitch_color"){x.fillStyle=["#ff426f","#43f6e8","#f9ec5d","#6e52ff"][i%4];x.fillRect(bx,by,bw,bh)}else x.drawImage(tmp,bx,by,bw,bh,clamp(bx+(i%2?1:-1)*step*3*a,0,w-bw),by,bw,bh)}x.restore();return}if(["glitch_static","glitch_vhs"].includes(alg)){const im=x.getImageData(0,0,w,h),d=im.data;for(let y=0;y<h;y++)for(let xx=0;xx<w;xx++){const i=(y*w+xx)*4,n=(((xx*37+y*17+(xx*y)%31)%23)-11)*a*3;for(let k=0;k<3;k++)d[i+k]=clamp(d[i+k]+n,0,255);if(alg==="glitch_vhs"&&y%Math.max(4,step*4)<step){d[i]=Math.min(255,d[i]+30*a);d[i+2]=Math.min(255,d[i+2]+55*a)}}x.putImageData(im,0,0);return}if(alg==="glitch_bitcrush"){const im=x.getImageData(0,0,w,h),d=im.data,n=Math.max(2,Math.round(10-8*a));for(let i=0;i<d.length;i+=4)for(let k=0;k<3;k++)d[i+k]=Math.round(d[i+k]/255*(n-1))*255/(n-1);x.putImageData(im,0,0);return}if(alg==="glitch_negative"){const im=x.getImageData(0,0,w,h),d=im.data;for(let y=0;y<h;y++)if(Math.floor(y/Math.max(4,step*2))%4===0)for(let xx=0;xx<w;xx++){let i=(y*w+xx)*4;for(let k=0;k<3;k++)d[i+k]=255-d[i+k]}x.putImageData(im,0,0);return}if(alg==="glitch_jpeg"){const sm=document.createElement("canvas"),q=Math.max(2,Math.round(step*(1+a*3)));sm.width=Math.max(1,Math.floor(w/q));sm.height=Math.max(1,Math.floor(h/q));sm.getContext("2d").drawImage(tmp,0,0,sm.width,sm.height);x.imageSmoothingEnabled=false;x.globalAlpha=.85*a;x.drawImage(sm,0,0,w,h);x.globalAlpha=1;return}}

const asciiSets={"classic":"@%#*+=-:. ","lowercase":"@abcdefghij","uppercase":"@ABCDEFGHIJ","latin":"ÆØÅÐÞßæøå","digits":"9876543210","hex":"0123456789ABCDEF","binary":"10","binaryBlocks":"█ ░█▓","punctuation":".,:;!?/\\\\|()[]{}<>","symbols":"◆◇○●□■△▲▽▼◈","math":"∑∏∫√∞≈≠≤≥±×÷","currency":"$€£¥₿¢₽₹₩","morse":"·−−··−·−·","monospaced":"▉▊▋▌▍▎▏ ","geometric":"■◆●▲· ","squares":"■□▪▫▣▤▥▦▧","triangles":"▲△▶▷▼▽◀◁","circles":"●○◉◎◌◍◐◑","stars":"★☆✦✧✩✪✫✬","blocks":"█▓▒░ .","shades":"█▓▒░ ","boxdraw":"┏┳┓┣╋┫┗┻┛","arrows":"←↖↑↗→↘↓↙↔↕","arrowsWide":"⇐⇖⇑⇗⇒⇘⇓⇙⇔⇕","ornamental":"❦❧❖✤✥✣✢✺","emoji":"█▓▒░◆◇●○","cards":"♠♥♦♣♤♡♢♧","chess":"♔♕♖♗♘♙♚♛♜♝♞♟","dice":"⚀⚁⚂⚃⚄⚅","domino":"🁣🁤🁥🁦🁧🁨","music":"♩♪♫♬♭♮♯","astrology":"☉☽☿♀♁♂♃♄","alchemy":"🜁🜂🜃🜄🜍🜔🜚","medieval":"♜♞♝♛♚⚔☩✠†‡","runes":"ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾ","runes2":"ᚠᚦᚩᚱᚳᚷᚹᛉᛏ","braille":"⣿⣷⣤⣀⠀","brailleFine":"⣿⣷⣯⣟⡿⢿⠿⠛","cyrillic":"ЖФЦЩЪЫЬЭЮЯ","greek":"ΩΨΦΧΥΤΣΡΠΝΜΛΚΙΘΗΖΕΔΓΒΑ","hebrew":"אבגדהוזחטי","arabic":"ابجدهوزحطي","hiragana":"あいうえおかきくけ","katakana":"アイウエオカキクケ","hangul":"가나다라마바사아자","kanji":"日月山川木火水金土","thai":"กขฃคฅฆงจฉชซ","devanagari":"अआइईउऊऋएऐओऔ"};

function makeAscii(image,cfg){
 const cols=clamp(Number(cfg.asciiWidth)||100,16,220),cell=clamp(Number(cfg.asciiCellSize)||8,4,20),cw=cell,ch=Math.round(cell*1.45);
 const naturalRows=Math.max(1,Math.round(cols*image.height/image.width*.52));
 const maxRows=Math.max(1,Math.floor(MAX_ASCII_OUTPUT_PIXELS/(cols*cw*ch)));
 const rows=Math.min(naturalRows,maxRows),sample=document.createElement("canvas");
 sample.width=cols;sample.height=rows;
 const sx=sample.getContext("2d",{willReadFrequently:true});
 sx.drawImage(image,0,0,cols,rows);
 const d=sx.getImageData(0,0,cols,rows).data,sets=asciiSets,base=sets[cfg.asciiSet]||sets.classic,extra=Array.from((cfg.asciiCustomChars||"").slice(0,10)),all=Array.from(new Set([...Array.from(base),...extra])),depth=clamp(Number(cfg.asciiDepth)||10,2,all.length),chars=[];
 for(let i=0;i<depth;i++){const idx=Math.round(i*(all.length-1)/Math.max(1,depth-1));chars.push(all[idx])}
 const out=document.createElement("canvas");out.width=cols*cw;out.height=rows*ch;
 out.tgrmlitherAsciiRowsLimited=rows<naturalRows;out.tgrmlitherAsciiNaturalRows=naturalRows;out.tgrmlitherAsciiRows=rows;
 const ctx=out.getContext("2d");
 if(cfg.asciiBgMode==="solid"){ctx.fillStyle=cfg.asciiBgColor||"#07110a";ctx.fillRect(0,0,out.width,out.height)}
 ctx.font=ch+"px monospace";ctx.textBaseline="top";
 const cs=colors(),mono=cfg.asciiTextColor||"#cafa6a",lines=[];
 for(let y=0;y<rows;y++){
  let line="";
  for(let xx=0;xx<cols;xx++){
   const i=(y*cols+xx)*4;let lv=clamp(lumin(d[i],d[i+1],d[i+2])+Number(cfg.asciiOffset||0)*2.55,0,255);if(cfg.invert)lv=255-lv;
   const ix=clamp(Math.floor((lv/255)*(chars.length-1)),0,chars.length-1),glyph=chars[ix];line+=glyph;
   let color=mono;if(cfg.asciiColorMode==="palette"){const pi=Math.round(lv/255*(cs.length-1));color="rgb("+cs[pi].join(",")+")"}else if(cfg.asciiColorMode==="source"){color="rgb("+d[i]+","+d[i+1]+","+d[i+2]+")"}
   let glow=0;
   if(cfg.neoGlowEnabled){
    const pos=cfg.neoGlowDirection==="vertical"?y/Math.max(1,rows-1):cfg.neoGlowDirection==="reverse"?1-xx/Math.max(1,cols-1):cfg.neoGlowDirection==="radial"?1-Math.min(1,Math.hypot(xx-cols/2,y-rows/2)/Math.max(1,Math.hypot(cols/2,rows/2))):xx/Math.max(1,cols-1);
    const phase=clamp(Number(cfg.neoGlowPhase??50),0,100)/100,center=phase%1,delta=Math.abs(pos-center),dist=Math.min(delta,1-delta),half=Math.max(.01,Number(cfg.neoGlowLength??18)/200);
    const falloff=clamp(1-dist/half,0,1);
    glow=Math.pow(falloff,.7)*clamp(Number(cfg.neoGlowBrightness??90),0,100)/100;
    if(glow===0)ctx.globalAlpha=clamp(Number(cfg.neoGlowVisibility??12)/100,0,1);
    else{
     ctx.globalAlpha=Math.max(clamp(Number(cfg.neoGlowVisibility??12)/100,0,1),glow);
     const baseColor=color.startsWith("rgb")?(color.match(/[\d.]+/g)||[]).slice(0,3).map(Number):hex(color),hot=hex(cfg.neoGlowColor||"#cafa6a");
     color="rgb("+baseColor.map((v,k)=>Math.round(v*(1-glow)+hot[k]*glow)).join(",")+")";
     ctx.shadowColor=cfg.neoGlowColor||"#cafa6a";
     ctx.shadowBlur=Math.max(0,cell*1.35*glow);
    }
   }
   ctx.fillStyle=color;ctx.fillText(glyph,xx*cw,y*ch);ctx.shadowBlur=0;ctx.globalAlpha=1;
  }
  lines.push(line);
 }
 ascii=lines.join("\n");applyEffects(out,cfg,cell);return out;
}
