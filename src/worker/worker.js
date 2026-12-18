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
/*__ENGINE_SHARED__*/
