"use strict";
(async function(){
/*__STORAGE_MODULE__*/
// Restore missing/corrupted localStorage entries from the IndexedDB mirror before any settings are read.
const __tgrmIdbHydration=await tgrmHydrateStorageFromIndexedDB();
// Captured before any top-level code saves defaults: distinguishes a fresh profile from an existing user.
const HAD_PRIOR_PROFILE=(()=>{try{return __tgrmIdbHydration.restored>0||Object.keys(localStorage).some(key=>key.startsWith("tgrmlither")||key.startsWith("ditherlab"))}catch(error){return false}})();
const $=id=>document.getElementById(id),clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const APP_VERSION="2.13.0";
let standaloneHtmlTemplate="";
const resourceMetrics={
 scratchCanvasesCreated:0,scratchCanvasesReleased:0,scratchPixelsReleased:0,sourceCanvasesReleased:0,
 imageBitmapsCreated:0,imageBitmapsClosed:0,imageBitmapsTransferred:0,lateImageBitmapsClosed:0,
 workerResources:null,batchResultBytes:0,batchResultUrls:0,transientDownloadUrls:0
};
let activeScratchCanvasScope=null;
const nativeDocumentCreateElement=document.createElement.bind(document);
document.createElement=function(tag,...args){
 const element=nativeDocumentCreateElement(tag,...args);
 if(String(tag).toLowerCase()==="canvas"&&activeScratchCanvasScope){
  element.__tgrmlitherScratchCanvas=true;
  resourceMetrics.scratchCanvasesCreated++;
  activeScratchCanvasScope.push(element);
 }
 return element;
};
function releaseCanvasBuffer(canvas,{source=false}={}){
 if(!canvas||canvas===out||canvas.id==="output"||canvas.id==="beforeOutput"||canvas.id==="videoOutput")return false;
 const pixels=Math.max(0,Number(canvas.width)||0)*Math.max(0,Number(canvas.height)||0);
 const tracked=canvas.__tgrmlitherScratchCanvas===true&&!canvas.__tgrmlitherScratchReleased;
 if(tracked)canvas.__tgrmlitherScratchReleased=true;
 try{canvas.width=0;canvas.height=0}catch(error){return false}
 if(tracked){resourceMetrics.scratchCanvasesReleased++;resourceMetrics.scratchPixelsReleased+=pixels}
 if(source)resourceMetrics.sourceCanvasesReleased++;
 return true;
}
function withTrackedScratchCanvases(operation){
 const parent=activeScratchCanvasScope,allocated=[];
 activeScratchCanvasScope=allocated;
 let result;
 try{result=operation()}
 catch(error){
  activeScratchCanvasScope=parent;
  if(parent)parent.push(...allocated);else for(const canvas of allocated)releaseCanvasBuffer(canvas);
  throw error;
 }
 activeScratchCanvasScope=parent;
 if(parent)parent.push(...allocated);
 else for(const canvas of allocated)if(canvas!==result)releaseCanvasBuffer(canvas);
 return result;
}
const mainBaseCache={source:null,signature:"",canvas:null,hits:0,misses:0};
function clearMainBaseCache(){
 if(mainBaseCache.canvas){try{mainBaseCache.canvas.width=0;mainBaseCache.canvas.height=0}catch(error){}}
 mainBaseCache.source=null;mainBaseCache.signature="";mainBaseCache.canvas=null;
}
function renderProcessingCanvas(image,cfg,renderMode){
 if(renderMode==="script"||(renderMode==="batch"&&cfg?.algorithm==="ascii"))return withTrackedScratchCanvases(()=>makeAscii(image,cfg));
 if((renderMode==="editor"||renderMode==="shape")&&cfg?.algorithm!=="ascii"){
  return withTrackedScratchCanvases(()=>{
   const signature=rasterBaseSignature(cfg,paletteColorsFor(cfg));
   let base=null;
   if(mainBaseCache.canvas&&mainBaseCache.source===image&&mainBaseCache.signature===signature){base=mainBaseCache.canvas;mainBaseCache.hits++;}
   else{
    mainBaseCache.misses++;
    const fresh=rasterBase(image,cfg),cache=mainBaseCache.canvas||nativeDocumentCreateElement("canvas");
    if(cache.width!==fresh.width)cache.width=fresh.width;
    if(cache.height!==fresh.height)cache.height=fresh.height;
    const cacheContext=cache.getContext("2d");
    if(!cacheContext)throw new Error("Canvas 2D context unavailable");
    cacheContext.clearRect(0,0,cache.width,cache.height);cacheContext.drawImage(fresh,0,0);
    releaseCanvasBuffer(fresh);
    mainBaseCache.source=image;mainBaseCache.signature=signature;mainBaseCache.canvas=cache;base=cache;
   }
   return finishRasterPipeline(base,image,cfg);
  });
 }
 return withTrackedScratchCanvases(()=>rasterPipeline(image,cfg));
}
function mergeWorkerResourceMetrics(snapshot){
 if(snapshot&&typeof snapshot==="object")resourceMetrics.workerResources={...snapshot};
}
function closeImageBitmap(bitmap,{late=false}={}){
 if(!bitmap||typeof bitmap.close!=="function")return false;
 try{bitmap.close()}catch(error){}
 resourceMetrics.imageBitmapsClosed++;
 if(late)resourceMetrics.lateImageBitmapsClosed++;
 return true;
}
const USER_DATA_STORAGE_KEYS=[
 "tgrmlithering-workspaces","ditherlab-presets","tgrmlither-palette-library",
 "tgrmlither-shape-presets","ditherlab-colors","tgrmlither-built-in-palette-overrides",
 "tgrmlither-favorite-algorithms","tgrmlither-theme","tgrmlither-shell","tgrmlither-inspector-level","tgrmlither-animation","tgrmlither-preview-behaviour","tgrmlither-palette-locks","tgrmlither-effect-locks","tgrmlither-hotkeys-v1"
];
const USER_DATA_STORAGE_KEY_SET=new Set(USER_DATA_STORAGE_KEYS);
const STORAGE_BACKUP_PREFIX="tgrmlither-backup-v1:";
const STORAGE_BACKUP_ITEM_LIMIT=512*1024;
const STORAGE_BACKUP_TOTAL_LIMIT=2*1024*1024;
const MAX_USER_BACKUP_BYTES=10*1024*1024;
const storageRecoveryNotices=new Set();
const pal={
moss:{name:"Moss Green",c:["#10160f","#334b2b","#7a9a47","#d9efad"]},
mono:{name:"Ink",c:["#111111","#505050","#a8a8a8","#f4f0e8"]},
amber:{name:"Amber CRT",c:["#1c0f0a","#73351c","#d07a26","#ffdf87"]},
cyber:{name:"Cyberpunk",c:["#12142b","#7138a8","#f44eaa","#60f2e0"]},
vapor:{name:"Vaporwave",c:["#211b3b","#7548ab","#e69ad0","#b7f4ed"]},
ocean:{name:"Cyanotype",c:["#081e31","#145b78","#3b9ba4","#d3f7e8"]},
rust:{name:"Oxide",c:["#251714","#7a3025","#ca6c42","#f1d5a7"]},
terminal:{name:"Terminal",c:["#06190f","#124628","#3e9a55","#a9ffc1"]},
rose:{name:"Rose CRT",c:["#21121d","#79314f","#d16e91","#ffe0df"]},
synth:{name:"Synthwave",c:["#100a2e","#4d1c91","#e743c4","#ffbd69"]},
pastel:{name:"Pastel Paper",c:["#384b5a","#80a5a5","#e9b9ab","#fff1cf"]},
fire:{name:"Afterburn",c:["#1d0b0a","#8c1c13","#ef5a24","#ffd66b"]},
mint:{name:"Mint Console",c:["#09211e","#23665a","#69bda0","#d6ffe2"]},
ice:{name:"Ice Print",c:["#0c223f","#376c9e","#89c5d8","#edf9ff"]},
orchid:{name:"Orchid",c:["#1a1334","#55408b","#bd75b6","#ffe0fa"]},
sepia:{name:"Sepia Film",c:["#281b14","#76543a","#c49a6c","#f7e6c7"]},
gameboy:{name:"Game Boy Classic",c:["#0f380f","#306230","#8bac0f","#9bbc0f"]},
gbpocket:{name:"Pocket Monochrome",c:["#0b0b0b","#55585c","#aeb4b7","#f4f5e9"]},
cga:{name:"CGA Signal",c:["#000000","#55ffff","#ff55ff","#ffffff"]},
c64:{name:"Commodore 64",c:["#352879","#6c5eb5","#8fbfdc","#ffffff"]},
sunset:{name:"Sunset Screenprint",c:["#21133e","#7e2f83","#e85b52","#ffd166"]},
arcade:{name:"Arcade RGB",c:["#080a1b","#2541b2","#ff2d75","#f8f7ee"]},
verdigris:{name:"Verdigris",c:["#153b3b","#377d70","#8bbf9f","#f0e7c8"]},
risograph:{name:"Risograph Duo",c:["#1c2c59","#e34c54","#f5d7b2","#fdf8e7"]},
pico8:{name:"PICO-8",c:["#000000","#1d2b53","#7e2553","#008751","#ab5236","#5f574f","#c2c3c7","#fff1e8","#ff004d","#ffa300","#ffec27","#00e436","#29adff","#83769c","#ff77a8","#ffccaa"]},
db16:{name:"DawnBringer 16",c:["#140c1c","#442434","#30346d","#4e4a4e","#854c30","#346524","#d04648","#757161","#597dce","#d27d2c","#8595a1","#6daa2c","#d2aa99","#6dc2ca","#dad45e","#deeed6"]},
custom:{name:"My Colors",c:loadStore("ditherlab-colors",["#10160f","#334b2b","#7a9a47","#d9efad"])}
};
const paletteLibrary=(()=>{const saved=loadStore("tgrmlither-palette-library",[]);if(!Array.isArray(saved))return[];return saved.filter(p=>p&&/^lib_[a-z0-9_-]{1,40}$/i.test(p.id||"")&&typeof p.name==="string"&&Array.isArray(p.colors)&&p.colors.length>=2&&p.colors.length<=16&&p.colors.every(c=>/^#[0-9a-f]{6}$/i.test(c))).map(p=>({id:p.id,name:p.name.slice(0,48),colors:p.colors.map(c=>c.toLowerCase())})).slice(0,100)})();
for(const entry of paletteLibrary)pal[entry.id]={name:entry.name,c:[...entry.colors]};
const savedPaletteOverrides=loadStore("tgrmlither-built-in-palette-overrides",{});
for(const [key,values] of Object.entries(savedPaletteOverrides||{}))if(Object.prototype.hasOwnProperty.call(pal,key)&&key!=="custom"&&Array.isArray(values)&&values.length>=2&&values.length<=16&&values.every(c=>/^#[0-9a-f]{6}$/i.test(c)))pal[key].c=[...values.map(c=>c.toLowerCase())];
const def={algorithm:"bayer4",scale:5,markScale:100,blend:100,smoothing:0,qualityMode:"balanced",serpentine:false,colorMatch:"rgb",linearDiffusion:false,jpegQuality:94,levels:4,threshold:0,patternAngle:45,patternShape:"circle",algorithmLayers:[],depth:70,contrast:100,brightness:0,midtones:50,highlights:50,blur:0,invert:false,palette:"moss",colorMode:"color",effects:[],effectOrder:["scanlines","glow","chromatic","vignette","noise","epsilon","jpeg","lick","stress","modlines","ripple","crtBend"],effectStrength:{scanlines:50,glow:50,chromatic:50,vignette:50,noise:50,epsilon:50,jpeg:50,lick:50,stress:50,modlines:50,ripple:50,crtBend:50},effectParams:{scanlines:{a:50,b:25},glow:{a:50,b:25},chromatic:{a:50,b:0},vignette:{a:45,b:55},noise:{a:25,b:0},epsilon:{a:25,b:50},jpeg:{a:50,b:50},lick:{a:50,b:35},stress:{a:50,b:35},modlines:{a:50,b:50},ripple:{a:55,b:35},crtBend:{a:45,b:40}},customColors:loadStore("ditherlab-colors",["#10160f","#334b2b","#7a9a47","#d9efad"]),shape:"circle",jitter:20,shapeDistribution:"uniform",shapeRotation:0,shapeThresholds:[25,50,75],customShapePath:"",customShapeViewBox:[0,0,100,100],shapeBands:[{shape:"circle",size:55,color:"#334b2b",rotation:0,customPath:"",customViewBox:[0,0,100,100]},{shape:"circle",size:70,color:"#7a9a47",rotation:0,customPath:"",customViewBox:[0,0,100,100]},{shape:"circle",size:85,color:"#b8d785",rotation:0,customPath:"",customViewBox:[0,0,100,100]},{shape:"circle",size:100,color:"#d9efad",rotation:0,customPath:"",customViewBox:[0,0,100,100]}],asciiWidth:100,asciiSet:"classic",asciiDepth:10,asciiCellSize:8,asciiOffset:0,asciiCustomChars:"",asciiColorMode:"palette",asciiBgMode:"transparent",asciiBgColor:"#07110a",asciiTextColor:"#cafa6a",neoGlowEnabled:false,neoGlowDirection:"horizontal",neoGlowLength:18,neoGlowBrightness:90,neoGlowVisibility:12,neoGlowPhase:50,neoGlowColor:"#cafa6a"};
pal.custom.c=def.customColors;
let quickStart=null,quickStartHideTimer=0,pendingRecipe=null;
let commandItems=[],commandFiltered=[],commandActive=0,commandPrevFocus=null;
let s={...def},src=null,srcName="demo-image",demo=true,original=false,ascii="",mode="editor",batch=[],batchRunning=false,batchCancelRequested=false,batchResultsData=[],batchLastSlots=[],batchResultsBytes=0,batchDownloadUrls=[],custom=loadStore("ditherlab-presets",[]),toastTimer=0,historyPast=[],historyFuture=[],historyCurrent=null,historyCurrentSignature="",historyTimer=0,restoringHistory=false,compareEnabled=false,comparePosition=50,algorithmFavorites=[],showFavoritesOnly=false,resultDirty=false,lastExported=false,lastRenderedSignature="",hasRendered=false,renderFrame=0;
const MAX_SOURCE_PIXELS=24000000,MAX_SOURCE_EDGE=32767,MAX_IMAGE_FILE_BYTES=128*1024*1024,MAX_PROJECT_FILE_BYTES=160*1024*1024,MAX_ASCII_OUTPUT_PIXELS=4000000,MAX_IMPORT_JSON_BYTES=5*1024*1024,MAX_SHAPE_SVG_BYTES=500000,MAX_BATCH_FILES=500,MAX_BATCH_RESULT_BYTES=128*1024*1024;
const PROJECT_SCHEMA_VERSION=3;
const DEFAULT_IMAGE_DECODE_TIMEOUT_MS=60000,DEFAULT_CANVAS_RECOVERY_TIMEOUT_MS=5000;
let imageDecodeTimeoutMs=DEFAULT_IMAGE_DECODE_TIMEOUT_MS,canvasRecoveryTimeoutMs=DEFAULT_CANVAS_RECOVERY_TIMEOUT_MS;
let canvasRecoveryActive=false,canvasRecoveryTimer=0,beforeCanvasRecoveryTimer=0;
const WORKSPACE_NAMES=["editor","shape","script","batch","video","live"];
const ANIMATION_MODES=["editor","shape","script","video"];
async function readLimitedText(file,maxBytes,errorMessage){
 if(!file||!Number.isFinite(Number(file.size))||file.size>maxBytes)throw Error(errorMessage);
 const text=await file.text();
 if(text.length>maxBytes)throw Error(errorMessage);
 return text;
}
const LAYER_ALGORITHMS=new Set([...Array.from($("algorithm").options).map(o=>o.value),"shape"].filter(v=>v&&v!=="ascii"));
const LAYER_BLEND_MODES=["normal","multiply","screen","overlay","darken","lighten","difference"];
const SHAPE_VALUES=new Set(Array.from($("shape").options).map(o=>o.value));
const ASCII_SET_VALUES=new Set(Array.from($("asciiSet").options).map(o=>o.value));
const ALGORITHM_VALUES=new Set([...LAYER_ALGORITHMS,"ascii"]);
const EFFECT_KEYS=["scanlines","glow","chromatic","vignette","noise","epsilon","jpeg","lick","stress","modlines","ripple","crtBend"];
const EFFECT_PARAM_DEFS={scanlines:{a:[50,"Шаг линий"],b:[25,"Толщина"]},glow:{a:[50,"Радиус"],b:[25,"Порог яркости"]},chromatic:{a:[50,"Сдвиг"],b:[0,"Угол"]},vignette:{a:[45,"Радиус"],b:[55,"Мягкость"]},noise:{a:[25,"Крупность зерна"],b:[0,"Цветной шум"]},epsilon:{a:[25,"Порог"],b:[50,"Радиус"]},jpeg:{a:[50,"Размер блока"],b:[50,"Смешение"]},lick:{a:[50,"Длина мазка"],b:[35,"Толщина"]},stress:{a:[50,"Амплитуда"],b:[35,"Частота"]},modlines:{a:[50,"Частота"],b:[50,"Амплитуда"]},ripple:{a:[55,"Амплитуда"],b:[35,"Частота"]},crtBend:{a:[45,"Изгиб"],b:[40,"Виньетка"]}};
function boundedShapePath(value){
 if(typeof value!=="string")return "";
 const path=value.trim();
 if(!path||path.length>12000)return "";
 const commands=(path.match(/[a-df-zA-DF-Z]/g)||[]).length;
 return commands>1500?"":path;
}
function cloneSettings(input){
 const raw=input&&typeof input==="object"?input:{},next={...def};
 for(const key of Object.keys(def))if(Object.prototype.hasOwnProperty.call(raw,key))next[key]=raw[key];
 const safeNumber=(value,fallback,min,max,integer=true)=>{
  if(value===null||value===undefined||(typeof value!=="number"&&typeof value!=="string")||(typeof value==="string"&&!value.trim()))return fallback;const n=Number(value);if(!Number.isFinite(n))return fallback;
  const bounded=clamp(n,min,max);return integer?Math.round(bounded):bounded;
 };
 const safeColor=(value,fallback)=>typeof value==="string"&&/^#[0-9a-f]{6}$/i.test(value)?value.toLowerCase():fallback;
 next.algorithm=ALGORITHM_VALUES.has(raw.algorithm)?raw.algorithm:def.algorithm;
 next.scale=safeNumber(raw.scale,def.scale,1,24);
 next.markScale=safeNumber(raw.markScale,def.markScale,20,180);
 next.blend=safeNumber(raw.blend,def.blend,0,100);
 next.smoothing=safeNumber(raw.smoothing,def.smoothing,0,100);
 next.qualityMode=["balanced","detail","max","ultra"].includes(raw.qualityMode)?raw.qualityMode:def.qualityMode;
 next.serpentine=raw.serpentine===true;
 next.colorMatch=["rgb","oklab"].includes(raw.colorMatch)?raw.colorMatch:"rgb";
 next.linearDiffusion=raw.linearDiffusion===true;
 next.jpegQuality=safeNumber(raw.jpegQuality,def.jpegQuality,70,100);
 next.levels=safeNumber(raw.levels,def.levels,2,16);
 next.threshold=safeNumber(raw.threshold,def.threshold,-80,80);
 next.patternAngle=safeNumber(raw.patternAngle,def.patternAngle,0,180);
 next.patternShape=["circle","square","diamond","triangle","line","cross"].includes(raw.patternShape)?raw.patternShape:def.patternShape;
 next.depth=safeNumber(raw.depth,def.depth,0,100);
 next.contrast=safeNumber(raw.contrast,def.contrast,50,180);
 next.brightness=safeNumber(raw.brightness,def.brightness,-80,80);
 next.midtones=safeNumber(raw.midtones,def.midtones,0,100);
 next.highlights=safeNumber(raw.highlights,def.highlights,0,100);
 next.blur=safeNumber(raw.blur,def.blur,0,5);
 next.invert=raw.invert===true;
 next.palette=typeof raw.palette==="string"&&Object.prototype.hasOwnProperty.call(pal,raw.palette)?raw.palette:def.palette;
 next.colorMode=["color","source","mono","duo"].includes(raw.colorMode)?raw.colorMode:def.colorMode;
 next.effects=Array.isArray(raw.effects)?[...new Set(raw.effects.filter(k=>EFFECT_KEYS.includes(k)))]:[];
 next.effectOrder=[...new Set([...(Array.isArray(raw.effectOrder)?raw.effectOrder:[]),...def.effectOrder].filter(k=>EFFECT_KEYS.includes(k)))];
 const strengths=raw.effectStrength&&typeof raw.effectStrength==="object"&&!Array.isArray(raw.effectStrength)?raw.effectStrength:{};
 next.effectStrength=Object.fromEntries(EFFECT_KEYS.map(k=>[k,safeNumber(strengths[k],def.effectStrength[k],0,100)]));
 const rawParams=raw.effectParams&&typeof raw.effectParams==="object"&&!Array.isArray(raw.effectParams)?raw.effectParams:{};
 next.effectParams=Object.fromEntries(EFFECT_KEYS.map(k=>{const source=rawParams[k]&&typeof rawParams[k]==="object"&&!Array.isArray(rawParams[k])?rawParams[k]:{};return [k,{a:safeNumber(source.a,def.effectParams[k].a,0,100),b:safeNumber(source.b,def.effectParams[k].b,0,100)}]}));
 next.algorithmLayers=(Array.isArray(raw.algorithmLayers)?raw.algorithmLayers:[]).slice(0,4).filter(layer=>layer&&typeof layer==="object"&&LAYER_ALGORITHMS.has(layer.algorithm)).map(layer=>({algorithm:layer.algorithm,opacity:safeNumber(layer.opacity,55,0,100),blend:LAYER_BLEND_MODES.includes(layer.blend)?layer.blend:"normal",enabled:layer.enabled!==false}));
 const colors=Array.isArray(raw.customColors)?raw.customColors:def.customColors;
 next.customColors=(Array.isArray(colors)?colors.filter(c=>typeof c==="string"&&/^#[0-9a-f]{6}$/i.test(c)).slice(0,16):[]).map(c=>c.toLowerCase());
 if(next.customColors.length<2)next.customColors=["#10160f","#334b2b","#7a9a47","#d9efad"];
 next.shape=SHAPE_VALUES.has(raw.shape)?raw.shape:def.shape;
 next.jitter=safeNumber(raw.jitter,def.jitter,0,80);
 next.shapeDistribution=["uniform","radial","horizontal","vertical","random","wave","edge"].includes(raw.shapeDistribution)?raw.shapeDistribution:def.shapeDistribution;
 next.shapeRotation=safeNumber(raw.shapeRotation,def.shapeRotation,-180,180);
 const thresholds=Array.isArray(raw.shapeThresholds)?raw.shapeThresholds:def.shapeThresholds;
 next.shapeThresholds=[0,1,2].map(i=>safeNumber(thresholds[i],def.shapeThresholds[i],[5,15,25][i],[85,90,95][i]));
 next.shapeThresholds.sort((a,b)=>a-b);
 const bands=Array.isArray(raw.shapeBands)?raw.shapeBands:def.shapeBands;
 next.customShapePath=boundedShapePath(raw.customShapePath);
 const globalBox=Array.isArray(raw.customShapeViewBox)&&raw.customShapeViewBox.length===4?raw.customShapeViewBox.map(Number):def.customShapeViewBox;
 next.customShapeViewBox=globalBox.every(Number.isFinite)&&globalBox[2]>0&&globalBox[3]>0?globalBox:[0,0,100,100];
 next.shapeBands=Array.from({length:4},(_,i)=>{
  const source=bands[i]&&typeof bands[i]==="object"&&!Array.isArray(bands[i])?bands[i]:{};
  const fallback=def.shapeBands[i];
  const rawBox=Array.isArray(source.customViewBox)&&source.customViewBox.length===4?source.customViewBox.map(Number):fallback.customViewBox;
  const customViewBox=rawBox.every(Number.isFinite)&&rawBox[2]>0&&rawBox[3]>0?rawBox:fallback.customViewBox;
  return {
   shape:SHAPE_VALUES.has(source.shape)?source.shape:fallback.shape,
   size:safeNumber(source.size,fallback.size,20,180),
   color:safeColor(source.color,fallback.color),
   rotation:safeNumber(source.rotation,fallback.rotation,-180,180),
   customPath:boundedShapePath(source.customPath),
   customViewBox
  };
 });
 next.asciiWidth=safeNumber(raw.asciiWidth,def.asciiWidth,32,220);
 next.asciiSet=ASCII_SET_VALUES.has(raw.asciiSet)?raw.asciiSet:def.asciiSet;
 next.asciiDepth=safeNumber(raw.asciiDepth,def.asciiDepth,2,16);
 next.asciiCellSize=safeNumber(raw.asciiCellSize,def.asciiCellSize,4,20);
 next.asciiOffset=safeNumber(raw.asciiOffset,def.asciiOffset,-100,100);
 next.asciiCustomChars=typeof raw.asciiCustomChars==="string"?raw.asciiCustomChars.slice(0,512):"";
 next.asciiColorMode=["palette","source","mono"].includes(raw.asciiColorMode)?raw.asciiColorMode:def.asciiColorMode;
 next.asciiBgMode=["transparent","solid"].includes(raw.asciiBgMode)?raw.asciiBgMode:def.asciiBgMode;
 next.asciiBgColor=safeColor(raw.asciiBgColor,def.asciiBgColor);
 next.asciiTextColor=safeColor(raw.asciiTextColor,def.asciiTextColor);
 next.neoGlowEnabled=raw.neoGlowEnabled===true;
 next.neoGlowDirection=["horizontal","reverse","vertical","radial"].includes(raw.neoGlowDirection)?raw.neoGlowDirection:def.neoGlowDirection;
 next.neoGlowLength=safeNumber(raw.neoGlowLength,def.neoGlowLength,2,60);
 next.neoGlowBrightness=safeNumber(raw.neoGlowBrightness,def.neoGlowBrightness,0,100);
 next.neoGlowVisibility=safeNumber(raw.neoGlowVisibility,def.neoGlowVisibility,0,100);
 next.neoGlowPhase=safeNumber(raw.neoGlowPhase,def.neoGlowPhase,0,100);
 next.neoGlowColor=safeColor(raw.neoGlowColor,def.neoGlowColor);
 // Transient temporal phase/seed values are produced by Animation Studio and must survive
 // cloneSettings on their way to the processing worker; they are never persisted as workspace state.
 const temporalPhase=Number(raw.temporalPhase),temporalSeed=Number(raw.temporalSeed);
 if(raw.temporalPhase!==undefined&&raw.temporalPhase!==null&&raw.temporalPhase!==""&&Number.isFinite(temporalPhase))next.temporalPhase=temporalPhase;
 if(raw.temporalSeed!==undefined&&raw.temporalSeed!==null&&raw.temporalSeed!==""&&Number.isFinite(temporalSeed))next.temporalSeed=temporalSeed;
 return next;
}
function defaultWorkspaceSettings(){
 const base=cloneSettings(def);
 return {
  editor:cloneSettings(base),
  shape:cloneSettings({...base,algorithm:"shape",effects:[]}),
  script:cloneSettings({...base,algorithm:"ascii",effects:[]}),
  batch:cloneSettings({...base,effects:[]}),
  video:cloneSettings({...base,effects:[]}),
  live:cloneSettings({...base,algorithm:"bayer4",scale:4,effects:["scanlines"],effectStrength:{...base.effectStrength,scanlines:24}})
 };
}
function normaliseWorkspaceSettings(raw){
 const defaults=defaultWorkspaceSettings();
 for(const name of WORKSPACE_NAMES)defaults[name]=cloneSettings(raw&&raw[name]&&typeof raw[name]==="object"?raw[name]:defaults[name]);
 if(["shape","ascii"].includes(defaults.editor.algorithm))defaults.editor.algorithm="bayer4";
 for(const name of ["batch","video","live"])if(["shape","ascii"].includes(defaults[name].algorithm))defaults[name].algorithm="bayer4";
 defaults.shape.algorithm="shape";
 defaults.script.algorithm="ascii";
 return defaults;
}
let workspaceSettings=normaliseWorkspaceSettings(loadStore("tgrmlithering-workspaces",null));
const neoGlowMigrationKey="tgrmlither-neoglow-position-v1";
if(!loadStore(neoGlowMigrationKey,false)){
 for(const name of WORKSPACE_NAMES)if(workspaceSettings[name]&&Number(workspaceSettings[name].neoGlowPhase)===0)workspaceSettings[name].neoGlowPhase=50;
 store("tgrmlithering-workspaces",workspaceSettings);
 store(neoGlowMigrationKey,true);
}
s=cloneSettings(workspaceSettings.editor);
function saveWorkspaceSettings(name=mode){
 if(!WORKSPACE_NAMES.includes(name))return false;
 const previous=workspaceSettings[name];
 const useAnimationBase=name===mode&&name!=="video"&&animationScrubBase&&(animationScrubPreviewed||animationExporting||(animationPlaying&&animationPlayBase));
 const next=cloneSettings(useAnimationBase?animationScrubBase:s);
 workspaceSettings[name]=next;
 if(store("tgrmlithering-workspaces",workspaceSettings)){
  if(name===mode&&ANIMATION_MODES.includes(name)){
   // Normal edits become the new animation base immediately, so the first scrub, play or export
   // never rolls settings back to the state captured when the workspace was opened.
   if(name==="video"||(!animationScrubPreviewed&&!animationExporting&&!animationPlaying))animationScrubBase=cloneSettings(next);
  }
  return true;
 }
 workspaceSettings[name]=previous;
 return false;
}
function effectScopeForMode(name=mode){return WORKSPACE_NAMES.includes(name)?name:null;}
function randomEffectSelection(probability=.68){
 const locked=effectLocks[mode]||{},currentlyEnabled=new Set(s.effects||[]);
 return EFFECT_KEYS.filter(key=>Object.prototype.hasOwnProperty.call(locked,key)?currentlyEnabled.has(key):Math.random()>probability);
}
function effectLockIcon(locked){
 return locked
  ? '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="4.5" y="10" width="15" height="10.5" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/><path d="M12 14.2v2.2"/></svg>'
  : '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="4.5" y="10" width="15" height="10.5" rx="2"/><path d="M8 10V7a4 4 0 0 1 7.5-2.7"/><path d="M12 14.2v2.2"/></svg>';
}
function syncEffectLockButtons(){
 document.querySelectorAll(".effect-lock[data-effect-lock]").forEach(button=>{
  const scope=button.closest("[data-effect-scope]")?.dataset.effectScope,key=button.dataset.effectLock;
  const locked=!!effectLocks[scope]?.[key],label=button.closest(".effect-control")?.querySelector("label")?.textContent.trim()||key;
  button.setAttribute("aria-pressed",String(locked));
  button.innerHTML=effectLockIcon(locked);
  button.title=locked?"Состояние эффекта зафиксировано для случайных стилей":"Зафиксировать текущее состояние для случайных стилей";
  button.setAttribute("aria-label",(locked?"Снять блокировку":"Зафиксировать состояние")+" · "+label);
 });
}
function buildWorkflowEffectsPanels(){
 const base=$("generalEffectsControl");
 if(!base||base.dataset.panelsBuilt==="true")return;
 base.dataset.panelsBuilt="true";
 base.dataset.effectScope="editor";
 base.querySelectorAll(".effect-control").forEach(row=>{
  if(row.querySelector(".effect-params"))return;
  const key=row.querySelector("[data-effect]")?.dataset.effect,meta=EFFECT_PARAM_DEFS[key];if(!meta)return;
  const box=document.createElement("div");box.className="effect-params";box.dataset.effectParams=key;
  const effectLabel=row.querySelector("label")?.textContent.trim()||key;
  for(const param of ["a","b"]){
   const [defaultValue,label]=meta[param],line=document.createElement("div");line.className="effect-param";
   const caption=document.createElement("span");caption.textContent=label;
   const input=document.createElement("input");input.type="range";input.min="0";input.max="100";input.step="1";input.value=String(defaultValue);input.dataset.effectParam=param;input.setAttribute("aria-label",effectLabel+" · "+label);
   const output=document.createElement("output");output.textContent=defaultValue+"%";
   line.append(caption,input,output);box.append(line);
  }
  row.append(box);
 });
 const createPanel=(scope,title,subtitle,anchor,where="afterend")=>{
  const panel=base.cloneNode(true);
  panel.id=scope+"EffectsControl";
  panel.dataset.effectScope=scope;
  panel.classList.add("hidden");
  panel.querySelector(".controltitle span").textContent=title;
  panel.querySelector(".controltitle small").textContent=subtitle;
  panel.querySelectorAll("[id]").forEach(el=>{if(el!==panel)el.id=scope+"-"+el.id});
  panel.querySelectorAll("label[for]").forEach(el=>el.htmlFor=scope+"-"+el.htmlFor);
  panel.setAttribute("aria-label",title);
  anchor.insertAdjacentElement(where,panel);
  return panel;
 };
 const batchPanel=createPanel("batch","04 / Эффекты пакетной обработки","BATCH FX",base);
 const videoPanel=createPanel("video","04 / Эффекты Video Lab","VIDEO FX",batchPanel);
 createPanel("live","04 / Эффекты Live Camera","LIVE FX",videoPanel);
 createPanel("shape","05 / Эффекты Shape Lab","SHAPE FX",$("shapeControl"));
 createPanel("script","05 / Эффекты Script Slayer","SCRIPT FX",$("asciiControl"));
 // Keep the advanced algorithm stack after workspace-specific sections so numbering follows
 // the visible workflow order in Shape Lab while staying directly after Effects in Editor.
 const stackPanel=$("algorithmStackControl");
 if(stackPanel&&$("exportControl"))$("exportControl").insertAdjacentElement("beforebegin",stackPanel);
}
let out=$("output");
const labels={"floyd":"Floyd–Steinberg","atkinson":"Atkinson","jarvis":"Jarvis–Judice–Ninke","stucki":"Stucki","burkes":"Burkes","sierra":"Sierra","sierra2":"Sierra Two-Row","sierraLite":"Sierra Lite","fan":"Fan","shiau2":"Shiau 2","shiau3":"Shiau 3","stevenson":"Stevenson–Arce","falseFloyd":"False Floyd–Steinberg","twoRow":"Two-row diffusion","simpleDiff":"Simple diffusion","bayer2":"Bayer 2×2","bayer4":"Bayer 4×4","bayer8":"Bayer 8×8","bayer16":"Bayer 16×16","blueNoise":"Blue Noise · Rank 16×16","beehive":"Beehive · Hexagonal Dither","clustered4":"Clustered Dot 4×4","clustered8":"Clustered Dot 8×8","halftone":"Halftone Dots","shape":"Shape Shifter","spiral":"Spiral Dither","crosshatch":"Crosshatch","diagonal":"Diagonal Hatch","waves":"Wave Dither","concentric":"Concentric Rings","lines":"Modulation Bars","modulation":"Modulation Lines","glitch_jpeg":"JPEG Glitch","glitch_chromatic":"Chromatic Aberration","glitch_scanlines":"CRT Scanlines","glitch_rows":"Row Displacement","glitch_pixels":"Pixel Sort","glitch_blocks":"Block Glitch","glitch_tearing":"Signal Tearing","glitch_static":"Digital Static","glitch_bitcrush":"Bitcrush","glitch_interlace":"Interlacing","glitch_vhs":"VHS Tracking","glitch_wave":"Wave Distortion","glitch_sort":"Luminance Sort","glitch_mosh":"Data Mosh","glitch_color":"Color Bars","glitch_negative":"Negative Bands","glitch_shift":"RGB Shift","special_cmyk":"CMYK Halftone","special_threshold":"Threshold","special_posterize":"Posterize","special_edges":"Edge Dither","special_emboss":"Emboss","special_contour":"Contour Map","special_mosaic":"Mosaic","special_stipple":"Stipple","special_thermal":"Thermal Map","special_xray":"X-Ray","special_relief":"Relief Print","special_ditherMask":"Dither Mask","special_grainMap":"Grain Map","special_invertBands":"Inverted Bands","special_woodcut":"Woodcut","special_outline":"Outline","pixel":"Pixel Poster","ascii":"Script Slayer / ASCII","ostromoukhov":"Ostromoukhov","riemersma":"Riemersma (Hilbert)","bayer32":"Bayer 32×32","yliluoma1":"Yliluoma Mix 1","yliluoma2":"Yliluoma Mix 2","blueNoise64":"Blue Noise 64×64"};
const PRESET_CATS=[["all","Все"],["dither","Дизеринг"],["retro","Ретро"],["glitch","Глитч"],["print","Принт"],["color","Цвет"],["ascii","ASCII"]];
let activePresetCategory="all";
const presets=[
{id:"moss",name:"Moss Print",desc:"Зелёная печать · ordered",tag:"EDITOR'S PICK",cat:"dither",c:{algorithm:"bayer4",scale:5,levels:4,contrast:112,palette:"moss"}},
{id:"ink",name:"Ink & Paper",desc:"Чернильный растр · 2 тона",tag:"MONOCHROME",cat:"print",c:{algorithm:"floyd",scale:4,levels:2,threshold:4,contrast:130,palette:"mono",colorMode:"mono"}},
{id:"amber",name:"Amber Terminal",desc:"Тёплый фосфорный экран",tag:"CRT / RETRO",cat:"retro",c:{algorithm:"atkinson",scale:5,levels:4,threshold:5,contrast:115,palette:"amber",effects:["scanlines","glow"],effectStrength:{scanlines:55,glow:45},effectParams:{scanlines:{a:55,b:32},glow:{a:45,b:22}}}},
{id:"cyber",name:"Neon Fragment",desc:"RGB-акценты и глитч",tag:"GLITCH",cat:"glitch",c:{algorithm:"bayer2",scale:4,contrast:125,brightness:4,palette:"cyber",levels:8,effects:["chromatic","noise"],effectStrength:{chromatic:55,noise:35},effectParams:{chromatic:{a:62,b:0},noise:{a:35,b:50}}}},
{id:"vapor",name:"Softwave",desc:"Пастель и мягкий свет",tag:"DREAMSCAPE",cat:"color",c:{algorithm:"halftone",scale:9,contrast:108,brightness:8,palette:"vapor",levels:6,effects:["glow","vignette"],effectStrength:{glow:45,vignette:40}}},
{id:"ocean",name:"Blue Archive",desc:"Холодная цианотипия",tag:"DUOTONE",cat:"print",c:{algorithm:"bayer8",scale:6,contrast:122,palette:"ocean",levels:5}},
{id:"rust",name:"Analog Oxide",desc:"Тёплая плёночная текстура",tag:"TEXTURE",cat:"print",c:{algorithm:"halftone",scale:7,contrast:115,palette:"rust",levels:5,effects:["noise","vignette"],effectStrength:{noise:38,vignette:50},effectParams:{noise:{a:45,b:15}}}},
{id:"terminal",name:"Green Phosphor",desc:"Монохромный ASCII-терминал",tag:"ASCII ARCADE",cat:"ascii",c:{workspace:"script",algorithm:"ascii",scale:4,contrast:124,levels:4,palette:"terminal",asciiSet:"classic",asciiWidth:112,asciiDepth:10,asciiCellSize:7,asciiColorMode:"palette",asciiBgMode:"solid",asciiBgColor:"#020a05",effects:["scanlines"],effectStrength:{scanlines:26},effectParams:{scanlines:{a:45,b:22}}}},
{id:"noir",name:"Noir Crosshatch",desc:"Гравюрная штриховка",tag:"ENGRAVING",cat:"print",c:{algorithm:"crosshatch",scale:4,levels:2,contrast:142,palette:"mono",colorMode:"mono",patternAngle:40,effects:["vignette","noise"],effectStrength:{vignette:55,noise:18},effectParams:{noise:{a:20,b:0}}}},
{id:"riso",name:"Riso Overprint",desc:"Двухкрасочная шелкография",tag:"RISOGRAPH",cat:"color",c:{algorithm:"bayer4",scale:4,levels:4,contrast:118,palette:"risograph",effects:["jpeg","noise"],effectStrength:{jpeg:22,noise:24},effectParams:{jpeg:{a:35,b:30},noise:{a:35,b:12}}}},
{id:"epsilon",name:"Epsilon Halo",desc:"Светящиеся контуры и ореол",tag:"EPSILON GLOW",cat:"dither",c:{algorithm:"bayer8",scale:5,levels:6,contrast:120,palette:"cyber",effects:["epsilon","glow"],effectStrength:{epsilon:82,glow:38},effectParams:{epsilon:{a:22,b:68},glow:{a:48,b:20}}}},
{id:"jpegfever",name:"JPEG Fever",desc:"Блочные артефакты и RGB-сдвиг",tag:"GLITCH",cat:"glitch",c:{algorithm:"glitch_jpeg",scale:5,depth:86,contrast:112,palette:"vapor",levels:6,effects:["jpeg","chromatic"],effectStrength:{jpeg:58,chromatic:38},effectParams:{jpeg:{a:62,b:58},chromatic:{a:55,b:8}}}},
{id:"crtbloom",name:"CRT Bloom",desc:"Выпуклый экран, скан-линии, bloom",tag:"CRT / RETRO",cat:"retro",c:{algorithm:"bayer4",scale:4,contrast:118,levels:5,palette:"terminal",effects:["scanlines","glow","crtBend"],effectStrength:{scanlines:48,glow:55,crtBend:45},effectParams:{scanlines:{a:52,b:34},glow:{a:58,b:18},crtBend:{a:48,b:38}}}},
{id:"datamosh",name:"Datamosh FM",desc:"Сорванные строки и цифровой шум",tag:"GLITCH",cat:"glitch",c:{algorithm:"glitch_mosh",scale:5,depth:88,contrast:122,palette:"cyber",levels:7,effects:["stress","noise","chromatic"],effectStrength:{stress:62,noise:40,chromatic:34},effectParams:{stress:{a:64,b:46},noise:{a:45,b:35},chromatic:{a:48,b:0}}}},
{id:"woodcut",name:"Medieval Woodcut",desc:"Средневековая гравюра на бумаге",tag:"WOODCUT",cat:"print",c:{algorithm:"special_woodcut",scale:3,levels:4,contrast:144,palette:"sepia",effects:["noise","vignette"],effectStrength:{noise:26,vignette:46},effectParams:{noise:{a:35,b:0}}}},
{id:"colorcat",name:"Color Cat Chrome",desc:"Многокрасочная палитра из фото",tag:"COLOR CAT",cat:"color",c:{algorithm:"floyd",scale:3,levels:12,contrast:112,threshold:0,palette:"pico8",effects:["glow"],effectStrength:{glow:24},effectParams:{glow:{a:32,b:28}}}},
{id:"gameboy",name:"Game Boy Camera",desc:"Карманная 4-оттенковая камера",tag:"HANDHELD",cat:"retro",c:{algorithm:"floyd",scale:3,levels:4,contrast:128,palette:"gameboy",effects:["scanlines","noise","vignette"],effectStrength:{scanlines:28,noise:24,vignette:34},effectParams:{scanlines:{a:42,b:22},noise:{a:55,b:0}}}},
{id:"c64",name:"Commodore Pixel",desc:"Пиксельный экран из 80-х",tag:"8-BIT",cat:"retro",c:{algorithm:"bayer8",scale:6,levels:4,contrast:116,palette:"c64",effects:["glow","scanlines"],effectStrength:{glow:30,scanlines:22}}},
{id:"blueprint",name:"Blueprint Plotter",desc:"Чертёжные контуры на синьке",tag:"PLOTTER",cat:"print",c:{algorithm:"special_contour",scale:4,contrast:128,levels:4,palette:"ocean",effects:["noise"],effectStrength:{noise:18},effectParams:{noise:{a:22,b:0}}}},
{id:"thermal",name:"Thermal Imager",desc:"Тепловизионная палитра",tag:"THERMAL",cat:"color",c:{algorithm:"special_thermal",scale:2,contrast:128,brightness:2,palette:"fire",levels:8,effects:["scanlines","glow","ripple"],effectStrength:{scanlines:26,glow:36,ripple:22},effectParams:{scanlines:{a:44,b:18},ripple:{a:35,b:48}}}},
{id:"stipple",name:"Stipple Engraving",desc:"Точечная гравюра на сепии",tag:"STIPPLE",cat:"print",c:{algorithm:"special_stipple",scale:2,contrast:132,palette:"sepia",levels:2,colorMode:"mono",effects:["noise"],effectStrength:{noise:16},effectParams:{noise:{a:22,b:0}}}},
{id:"cmyk",name:"Printshop CMYK",desc:"Полиграфический растр CMYK",tag:"CMYK HALFTONE",cat:"print",c:{algorithm:"special_cmyk",scale:4,contrast:116,levels:4,palette:"mono",effects:["noise"],effectStrength:{noise:14},effectParams:{noise:{a:18,b:0}}}},
{id:"arcade",name:"Pixel Poster Pop",desc:"Плакатные цвета и крупный пиксель",tag:"COLOR",cat:"color",c:{algorithm:"pixel",scale:5,levels:8,contrast:122,brightness:3,palette:"arcade",effects:["noise","glow","vignette"],effectStrength:{noise:26,glow:28,vignette:30},effectParams:{noise:{a:30,b:28}}}},
{id:"neonmatrix",name:"Neo Glow Matrix",desc:"ASCII с бегущей неоновой полосой",tag:"NEO GLOW",cat:"ascii",c:{workspace:"script",algorithm:"ascii",palette:"terminal",asciiSet:"binaryBlocks",asciiWidth:96,asciiDepth:10,asciiCellSize:8,asciiColorMode:"palette",asciiBgMode:"solid",asciiBgColor:"#020a05",neoGlowEnabled:true,neoGlowDirection:"horizontal",neoGlowLength:20,neoGlowBrightness:92,neoGlowVisibility:16,neoGlowPhase:32,effects:["scanlines"],effectStrength:{scanlines:24}}}
];

function storageChecksum(value){
 let hash=2166136261;
 for(let i=0;i<value.length;i++){hash^=value.charCodeAt(i);hash=Math.imul(hash,16777619)}
 return (hash>>>0).toString(16).padStart(8,"0");
}
function queueStorageNotice(key,message){
 if(storageRecoveryNotices.has(key))return;
 storageRecoveryNotices.add(key);
 setTimeout(()=>say(message),0);
}
function readStorageBackup(key){
 if(!USER_DATA_STORAGE_KEY_SET.has(key))return null;
 try{
  const raw=localStorage.getItem(STORAGE_BACKUP_PREFIX+key);
  if(!raw)return null;
  const envelope=JSON.parse(raw);
  if(envelope?.format!=="tgrmlither-storage-backup"||envelope.version!==1||envelope.key!==key||typeof envelope.raw!=="string"||envelope.checksum!==storageChecksum(envelope.raw))return null;
  const value=JSON.parse(envelope.raw);
  return {raw:envelope.raw,value};
 }catch(error){return null}
}
function loadStore(k,f){
 let raw=null;
 try{raw=localStorage.getItem(k)}catch(error){return f}
 if(raw===null)return f;
 try{return JSON.parse(raw)}catch(error){
  const backup=readStorageBackup(k);
  if(backup){
   try{localStorage.setItem(k,backup.raw);tgrmQueueIdbWrite(k,backup.raw)}catch(storageError){}
   queueStorageNotice(k,"Повреждённые настройки восстановлены из резервной копии");
   return backup.value;
  }
  queueStorageNotice(k,"Не удалось прочитать сохранённые данные. Используются настройки по умолчанию");
  return f;
 }
}
function writeStorageBackup(key,previousRaw){
 if(!USER_DATA_STORAGE_KEY_SET.has(key)||typeof previousRaw!=="string"||previousRaw.length>STORAGE_BACKUP_ITEM_LIMIT)return null;
 try{JSON.parse(previousRaw)}catch(error){return null}
 const backupKey=STORAGE_BACKUP_PREFIX+key,previousBackup=localStorage.getItem(backupKey);
 const envelope=JSON.stringify({format:"tgrmlither-storage-backup",version:1,key,createdAt:new Date().toISOString(),checksum:storageChecksum(previousRaw),raw:previousRaw});
 let total=0;
 for(const candidate of USER_DATA_STORAGE_KEYS){
  if(candidate===key)continue;
  total+=(localStorage.getItem(STORAGE_BACKUP_PREFIX+candidate)||"").length;
 }
 if(total+envelope.length>STORAGE_BACKUP_TOTAL_LIMIT)return null;
 try{localStorage.setItem(backupKey,envelope);return {backupKey,previousBackup,envelope}}catch(error){return null}
}
function store(k,v){
 let raw,backup=null;
 try{
  raw=JSON.stringify(v);
  if(typeof raw!=="string")throw new Error("Данные невозможно сериализовать");
  let previous=null;
  try{previous=localStorage.getItem(k)}catch(error){}
  if(previous!==null&&previous!==raw)backup=writeStorageBackup(k,previous);
  try{
   localStorage.setItem(k,raw);
   if(localStorage.getItem(k)!==raw)throw new Error("Проверка сохранения не пройдена");
   tgrmQueueIdbWrite(k,raw);
   return true;
  }catch(writeError){
   // A just-created backup must not consume the last free quota needed by the primary save.
   if(backup){
    try{if(localStorage.getItem(backup.backupKey)===backup.envelope)localStorage.removeItem(backup.backupKey)}catch(error){}
    try{
     localStorage.setItem(k,raw);
     if(localStorage.getItem(k)!==raw)throw new Error("Проверка сохранения не пройдена");
     if(backup.previousBackup!==null)try{localStorage.setItem(backup.backupKey,backup.previousBackup)}catch(error){}
     tgrmQueueIdbWrite(k,raw);
     return true;
    }catch(retryError){}
   }
   throw writeError;
  }
 }catch(error){
  say("Не удалось сохранить данные. Освободите место в хранилище или экспортируйте резервную копию.");
  return false;
 }
}
function storeTransaction(entries){
 const snapshots=new Map();
 try{for(const [key] of entries)snapshots.set(key,localStorage.getItem(key))}
 catch(error){say("Не удалось проверить сохранность предыдущих данных");return false}
 const written=[];
 for(const [key,value] of entries){
  if(!store(key,value)){
   for(const changed of written.reverse()){
    try{const raw=snapshots.get(changed);if(raw===null)localStorage.removeItem(changed);else localStorage.setItem(changed,raw)}catch(error){}
   }
   return false;
  }
  written.push(key);
 }
 return true;
}
function say(m){$("toast").textContent=m;$("toast").classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>$("toast").classList.remove("show"),2400)}

function normaliseBackupEntry(key,value){
 if(key===ANIMATION_STORAGE_KEY)return AnimationEngine.normalise(value);
 if(key===PREVIEW_BEHAVIOUR_KEY){if(!["live","balanced","still"].includes(value))throw Error("Некорректный режим предпросмотра");return value}
 if(key===PALETTE_LOCKS_KEY){if(!value||typeof value!=="object"||Array.isArray(value))throw Error("Некорректные блокировки палитры");const clean={};for(const [palette,flags] of Object.entries(value)){if(!Array.isArray(flags)||flags.length>16||!flags.every(flag=>typeof flag==="boolean"))throw Error("Некорректные блокировки цвета");clean[palette.slice(0,64)]=[...flags]}return clean}
 if(key===EFFECT_LOCKS_STORAGE_KEY)return normaliseEffectLocks(value,true);
 if(key==="tgrmlithering-workspaces"){
  if(!value||typeof value!=="object"||Array.isArray(value))throw Error("Структура рабочих пространств повреждена");
  return normaliseWorkspaceSettings(value);
 }
 if(key==="ditherlab-presets"){
  if(!Array.isArray(value)||value.length>100)throw Error("Некорректный список пресетов");
  return value.map(item=>{
   if(!item||typeof item!=="object"||typeof item.name!=="string"||!item.name.trim()||!item.c||typeof item.c!=="object"||Array.isArray(item.c))throw Error("Некорректный пользовательский пресет");
   return {name:item.name.trim().slice(0,48),desc:typeof item.desc==="string"?item.desc.slice(0,160):"Пользовательская комбинация",workspace:WORKSPACE_NAMES.includes(item.workspace)?item.workspace:"editor",c:cloneSettings(item.c)};
  });
 }
 if(key==="tgrmlither-palette-library"){
  if(!Array.isArray(value)||value.length>100)throw Error("Некорректная библиотека палитр");
  const seen=new Set();
  return value.map(item=>{
   if(!item||typeof item!=="object"||!/^lib_[a-z0-9_-]{1,40}$/i.test(item.id||"")||seen.has(item.id)||typeof item.name!=="string"||!Array.isArray(item.colors)||item.colors.length<2||item.colors.length>16||!item.colors.every(color=>typeof color==="string"&&/^#[0-9a-f]{6}$/i.test(color)))throw Error("Некорректная запись библиотеки палитр");
   seen.add(item.id);return {id:item.id,name:item.name.trim().slice(0,48)||"Моя палитра",colors:item.colors.map(color=>color.toLowerCase())};
  });
 }
 if(key==="tgrmlither-shape-presets"){
  if(!Array.isArray(value)||value.length>50)throw Error("Некорректная библиотека Shape Shifter");
  const seen=new Set();
  return value.map(item=>{
   if(!item||typeof item!=="object"||!/^user_[a-z0-9_-]{1,48}$/i.test(item.id||"")||seen.has(item.id)||typeof item.name!=="string"||!item.profile)throw Error("Некорректный Shape Shifter пресет");
   seen.add(item.id);return {id:item.id,name:item.name.trim().slice(0,48)||"Shape preset",profile:cleanShapeProfile(item.profile)};
  });
 }
 if(key==="ditherlab-colors"){
  if(!Array.isArray(value)||value.length<2||value.length>16||!value.every(color=>typeof color==="string"&&/^#[0-9a-f]{6}$/i.test(color)))throw Error("Некорректная пользовательская палитра");
  return value.map(color=>color.toLowerCase());
 }
 if(key==="tgrmlither-built-in-palette-overrides"){
  if(!value||typeof value!=="object"||Array.isArray(value))throw Error("Некорректные переопределения палитр");
  const clean={};
  for(const [id,colors] of Object.entries(value)){
   if(!Object.prototype.hasOwnProperty.call(pal,id)||id==="custom"||!Array.isArray(colors)||colors.length<2||colors.length>16||!colors.every(color=>typeof color==="string"&&/^#[0-9a-f]{6}$/i.test(color)))throw Error("Некорректная встроенная палитра: "+id);
   clean[id]=colors.map(color=>color.toLowerCase());
  }
  return clean;
 }
 if(key==="tgrmlither-favorite-algorithms"){
  if(!Array.isArray(value)||value.length>100)throw Error("Некорректное избранное алгоритмов");
  const known=new Set(Object.keys(labels));
  if(!value.every(item=>typeof item==="string"&&known.has(item)))throw Error("В резервной копии есть неизвестный алгоритм");
  return [...new Set(value)];
 }
 if(key==="tgrmlither-theme"){
  if(!value||typeof value!=="object"||Array.isArray(value))throw Error("Некорректная тема интерфейса");
  const id=value.id==="custom"||Object.prototype.hasOwnProperty.call(APP_THEMES,value.id)?value.id:"custom";
  return {id,vars:safeThemeVars(value.vars)};
 }
 if(key==="tgrmlither-shell"){
  if(!["xp","studio"].includes(value))throw Error("Некорректная оболочка интерфейса");
  return value;
 }
 if(key==="tgrmlither-inspector-level"){
  if(!["basic","advanced"].includes(value))throw Error("Некорректный уровень настроек");
  return value;
 }
 if(key==="tgrmlither-hotkeys-v1"){
  if(!value||typeof value!=="object"||Array.isArray(value))throw Error("Некорректные горячие клавиши");
  return {version:1,bindings:normaliseHotkeyBindings(value.bindings&&typeof value.bindings==="object"&&!Array.isArray(value.bindings)?value.bindings:value)};
 }
 throw Error("Неизвестный раздел резервной копии");
}
function exportUserBackup(){
 if(animationExporting||animationPlaying){say("Остановите анимацию перед созданием резервной копии");return}
 try{
  if(WORKSPACE_NAMES.includes(mode))saveWorkspaceSettings(mode);
  const data={};
  for(const key of USER_DATA_STORAGE_KEYS){
   const value=loadStore(key,undefined);
   if(value!==undefined)data[key]=value;
  }
  data["tgrmlithering-workspaces"]=workspaceSettings;
  data["tgrmlither-theme"]={id:document.body.dataset.theme||"night",vars:Object.fromEntries(THEME_KEYS.map(key=>[key,getComputedStyle(document.documentElement).getPropertyValue(key).trim()]))};
  data["tgrmlither-shell"]=document.body.dataset.shell||"xp";
  data["tgrmlither-inspector-level"]=document.body.dataset.inspectorLevel||"basic";
  data["tgrmlither-favorite-algorithms"]=[...algorithmFavorites];
  data["ditherlab-colors"]=[...(s.customColors||pal.custom.c)];
  data[ANIMATION_STORAGE_KEY]=animationClip;data[PREVIEW_BEHAVIOUR_KEY]=previewBehaviour;data[PALETTE_LOCKS_KEY]=paletteLocks;
  const doc={format:"tgrmlither-user-backup",version:1,createdAt:new Date().toISOString(),appVersion:APP_VERSION,data};
  const json=JSON.stringify(doc,null,2);
  if(json.length>MAX_USER_BACKUP_BYTES)throw Error("Резервная копия превышает лимит 10 МБ");
  download(new Blob([json],{type:"application/json;charset=utf-8"}),"TGRMLither-backup.json");
  say("Резервная копия подготовлена · "+Object.keys(data).length+" разделов");
 }catch(error){say(error?.message||"Не удалось создать резервную копию")}
}
async function importUserBackup(file){
 if(!file)return;
 if(!Number.isFinite(Number(file.size))||file.size>MAX_USER_BACKUP_BYTES){say("Файл резервной копии превышает лимит 10 МБ");return}
 try{
  const doc=JSON.parse(await readLimitedText(file,MAX_USER_BACKUP_BYTES,"Файл резервной копии превышает лимит 10 МБ"));
  if(doc?.format!=="tgrmlither-user-backup"||doc.version!==1||!doc.data||typeof doc.data!=="object"||Array.isArray(doc.data))throw Error("Формат резервной копии не распознан");
  const entries=Object.entries(doc.data);
  if(!entries.length||entries.some(([key])=>!USER_DATA_STORAGE_KEY_SET.has(key)))throw Error("Резервная копия содержит неизвестные разделы");
  const validated={};
  for(const [key,value] of entries)validated[key]=normaliseBackupEntry(key,value);
  if(!confirm("Восстановить "+entries.length+" разделов из резервной копии? Текущие пользовательские настройки будут заменены."))return;
  const previous=new Map(entries.map(([key])=>[key,localStorage.getItem(key)]));
  const written=[];
  try{
   for(const [key,value] of Object.entries(validated)){
    if(!store(key,value))throw Error("Не удалось сохранить раздел: "+key);
    written.push(key);
   }
   for(const key of written){
    const expected=JSON.stringify(validated[key]);
    if(localStorage.getItem(key)!==expected)throw Error("Проверка восстановления не пройдена: "+key);
   }
  }catch(error){
   let rollbackOk=true;
   for(const key of written.reverse()){
    try{
     const raw=previous.get(key);
     if(raw===null)localStorage.removeItem(key);else localStorage.setItem(key,raw);
     if(localStorage.getItem(key)!==raw)rollbackOk=false;
    }catch(rollbackError){rollbackOk=false}
   }
   throw Error(rollbackOk?"Восстановление отменено. Прежние данные сохранены.":"Не удалось полностью откатить восстановление. Проверьте резервную копию и свободное место.");
  }
  say("Резервная копия восстановлена. Перезапускаю приложение…");
  setTimeout(()=>location.reload(),450);
 }catch(error){say(error?.message||"Не удалось восстановить резервную копию")}
}
function bindUserBackupControls(){
 $("exportUserBackup").onclick=exportUserBackup;
 $("importUserBackup").onclick=()=>$("userBackupInput").click();
 $("userBackupInput").onchange=async event=>{
  const file=event.target.files?.[0];
  if(file)await importUserBackup(file);
  event.target.value="";
 };
}

const APP_THEMES={
 night:{name:"Acid Night",vars:{"--bg":"#11130f","--panel":"#191c17","--panel2":"#20241e","--line":"#30372c","--text":"#eff3e9","--muted":"#9aa393","--acid":"#cafa6a","--purple":"#b5a3ff"}},
 terminal:{name:"Terminal Green",vars:{"--bg":"#07140c","--panel":"#0c2114","--panel2":"#12301c","--line":"#285239","--text":"#e1ffe8","--muted":"#8fbd9c","--acid":"#72ffa0","--purple":"#b3f3c5"}},
 violet:{name:"Violet Signal",vars:{"--bg":"#110d1b","--panel":"#1c1428","--panel2":"#291c3a","--line":"#433152","--text":"#f2eaff","--muted":"#b5a6c6","--acid":"#ff84d8","--purple":"#b8a5ff"}},
 paper:{name:"Paper Studio",vars:{"--bg":"#eee9dc","--panel":"#faf6eb","--panel2":"#e3dccb","--line":"#bcb29d","--text":"#272820","--muted":"#6f7164","--acid":"#bd4b2e","--purple":"#6852a6"}}
};
const THEME_KEYS=["--bg","--panel","--panel2","--line","--text","--muted","--acid","--purple"];
const THEME_COLOR_INPUTS={"themeColorBg":"--bg","themeColorPanel":"--panel","themeColorPanel2":"--panel2","themeColorLine":"--line","themeColorText":"--text","themeColorMuted":"--muted","themeColorAcid":"--acid","themeColorPurple":"--purple"};
function safeThemeVars(vars){if(!vars||typeof vars!=="object")throw Error("theme");const clean={};for(const key of THEME_KEYS){const v=vars[key];if(typeof v!=="string"||!/^#[0-9a-f]{6}$/i.test(v))throw Error("theme color");clean[key]=v.toLowerCase()}return clean}
function syncThemeColorInputs(vars){for(const [id,key] of Object.entries(THEME_COLOR_INPUTS)){const el=$(id);if(el&&vars[key])el.value=vars[key]}}
function applyTheme(theme,persist=true){let id,vars;if(typeof theme==="string"&&Object.prototype.hasOwnProperty.call(APP_THEMES,theme)){id=theme;vars={...APP_THEMES[theme].vars}}else if(theme&&typeof theme==="object"){id=theme.id==="custom"?"custom":(Object.prototype.hasOwnProperty.call(APP_THEMES,theme.id)?theme.id:"custom");vars=safeThemeVars(theme.vars)}else{id="night";vars={...APP_THEMES.night.vars}}for(const key of THEME_KEYS)document.documentElement.style.setProperty(key,vars[key]);document.documentElement.style.colorScheme=id==="paper"?"light":"dark";document.body.dataset.theme=id;const themeMeta=document.querySelector('meta[name="theme-color"]');if(themeMeta)themeMeta.content=vars["--bg"]||vars["--panel"]||"#245edb";if($("themePicker"))$("themePicker").value=id;syncThemeColorInputs(vars);const persisted=persist?store("tgrmlither-theme",{id,vars}):true;return {id,vars,persisted}}
function bindThemeControls(){const saved=loadStore("tgrmlither-theme",null);try{applyTheme(saved||"night",false)}catch(err){applyTheme("night",false)}$("themePicker").onchange=()=>{const id=$("themePicker").value;if(id==="custom"){$("themeStatus").textContent="Настройте восемь цветов ниже и нажмите «Применить мои цвета».";syncThemeColorInputs(Object.fromEntries(THEME_KEYS.map(k=>[k,getComputedStyle(document.documentElement).getPropertyValue(k).trim()])));return}applyTheme(id)};$("applyCustomTheme").onclick=()=>{try{const vars=Object.fromEntries(THEME_KEYS.map(k=>[k,$(Object.keys(THEME_COLOR_INPUTS).find(id=>THEME_COLOR_INPUTS[id]===k)).value]));const result=applyTheme({id:"custom",vars});$("themeStatus").textContent=result.persisted?"Собственная тема применена и сохранена.":"Цвета применены, но не сохранены. Проверьте свободное место в хранилище.";if(result.persisted)say("Собственная тема сохранена")}catch(err){say("Не удалось применить собственную тему")}};$("makeThemeCode").onclick=async()=>{const id=document.body.dataset.theme||"night",vars=Object.fromEntries(THEME_KEYS.map(k=>[k,getComputedStyle(document.documentElement).getPropertyValue(k).trim()]));const code=encodeShareCode("TGRMTHEME1:",{format:"tgrmlither-theme",version:1,id,vars});$("themeCodeInput").value=code;const copied=await copyText(code);$("themeStatus").textContent=copied?"Код скопирован — можно отправлять.":"Код создан в поле, скопируйте его вручную.";say(copied?"Код темы скопирован":"Код темы готов")};$("applyThemeCode").onclick=()=>{try{const doc=decodeShareCode($("themeCodeInput").value,"TGRMTHEME1:");if(doc.format!=="tgrmlither-theme"||doc.version!==1)throw Error("format");const result=applyTheme({id:doc.id,vars:safeThemeVars(doc.vars)});$("themeStatus").textContent=result.persisted?"Тема «"+(Object.prototype.hasOwnProperty.call(APP_THEMES,result.id)?APP_THEMES[result.id].name:"Моя тема")+"» применена и сохранена.":"Тема применена, но не сохранена. Проверьте свободное место в хранилище.";if(result.persisted)say("Код темы применён")}catch(err){$("themeStatus").textContent="Код темы неверный или повреждён.";say("Не удалось применить код темы")}};document.addEventListener("pointerdown",event=>{const menu=$("themeMenu");if(menu?.open&&!menu.contains(event.target))menu.open=false});document.addEventListener("keydown",event=>{if(event.key==="Escape"&&$("themeMenu")?.open)$("themeMenu").open=false})}

function hex(h){return [parseInt(h.slice(1,3),16),parseInt(h.slice(3,5),16),parseInt(h.slice(5,7),16)]}
function lumin(r,g,b){return .2126*r+.7152*g+.0722*b}

const SHAPE_OPTIONS=["circle","square","diamond","triangle","line","cross","hexagon","star","ring","chevron","custom"];
const SHAPE_PRESETS={
 classic:{name:"Classic Dots",shape:"circle",jitter:20,shapeDistribution:"uniform",shapeRotation:0,shapeThresholds:[25,50,75],shapeBands:[{shape:"circle",size:55,color:"#334b2b",rotation:0},{shape:"circle",size:70,color:"#7a9a47",rotation:0},{shape:"circle",size:85,color:"#b8d785",rotation:0},{shape:"circle",size:100,color:"#d9efad",rotation:0}]},
 starfield:{name:"Star Field",shape:"star",jitter:30,shapeDistribution:"radial",shapeRotation:0,shapeThresholds:[22,48,76],shapeBands:[{shape:"star",size:48,color:"#17234d",rotation:0},{shape:"star",size:64,color:"#4c5ea8",rotation:18},{shape:"diamond",size:78,color:"#a4baf7",rotation:45},{shape:"circle",size:95,color:"#fff2ce",rotation:0}]},
 crossstitch:{name:"Cross Stitch",shape:"cross",jitter:8,shapeDistribution:"uniform",shapeRotation:45,shapeThresholds:[28,52,77],shapeBands:[{shape:"cross",size:45,color:"#2b1e36",rotation:0},{shape:"cross",size:60,color:"#8f354e",rotation:0},{shape:"cross",size:74,color:"#e27d5f",rotation:45},{shape:"cross",size:90,color:"#f8d9a0",rotation:45}]},
 orbit:{name:"Orbital Rings",shape:"ring",jitter:24,shapeDistribution:"radial",shapeRotation:0,shapeThresholds:[18,44,74],shapeBands:[{shape:"ring",size:48,color:"#11223f",rotation:0},{shape:"ring",size:66,color:"#256b90",rotation:30},{shape:"ring",size:84,color:"#7ccbd0",rotation:60},{shape:"circle",size:100,color:"#e5ffff",rotation:0}]},
 geometrics:{name:"Geometric Signal",shape:"hexagon",jitter:16,shapeDistribution:"wave",shapeRotation:30,shapeThresholds:[24,50,78],shapeBands:[{shape:"hexagon",size:48,color:"#17211e",rotation:0},{shape:"diamond",size:65,color:"#397565",rotation:15},{shape:"triangle",size:78,color:"#91ae87",rotation:30},{shape:"star",size:92,color:"#eff3c5",rotation:0}]},
 signal:{name:"Signal Sweep",shape:"line",jitter:8,shapeDistribution:"horizontal",shapeRotation:0,shapeThresholds:[20,45,72],shapeBands:[{shape:"line",size:52,color:"#0c1b2c",rotation:-20},{shape:"line",size:66,color:"#28557a",rotation:0},{shape:"line",size:82,color:"#61a7b7",rotation:20},{shape:"line",size:100,color:"#e4f6f3",rotation:45}]},
 chevrons:{name:"Chevron Tape",shape:"chevron",jitter:18,shapeDistribution:"vertical",shapeRotation:0,shapeThresholds:[26,51,75],shapeBands:[{shape:"chevron",size:48,color:"#30152e",rotation:0},{shape:"chevron",size:64,color:"#803a79",rotation:30},{shape:"chevron",size:80,color:"#dc78c0",rotation:60},{shape:"diamond",size:96,color:"#ffd3ed",rotation:0}]}
};
function shapeProfile(){return {shape:s.shape||"circle",jitter:Number(s.jitter??20),shapeDistribution:s.shapeDistribution||"uniform",shapeRotation:Number(s.shapeRotation)||0,shapeThresholds:[...(s.shapeThresholds||def.shapeThresholds)],shapeBands:(s.shapeBands||def.shapeBands).map(b=>({...b,customPath:boundedShapePath(b.customPath),customViewBox:Array.isArray(b.customViewBox)?b.customViewBox.slice(0,4):[0,0,100,100]})),customShapePath:boundedShapePath(s.customShapePath),customShapeViewBox:Array.isArray(s.customShapeViewBox)?s.customShapeViewBox.slice(0,4):[0,0,100,100]}}
function shapeStore(){const saved=loadStore("tgrmlither-shape-presets",[]);return Array.isArray(saved)?saved.filter(p=>p&&/^user_[a-z0-9_-]{1,48}$/i.test(p.id||"")&&typeof p.name==="string"&&p.profile&&Array.isArray(p.profile.shapeBands)).slice(0,50):[]}
function renderShapePresetOptions(){const select=$("shapePresetSelect");if(!select)return;const previous=select.value;select.innerHTML="";const built=document.createElement("optgroup");built.label="Встроенные пресеты";for(const [id,p] of Object.entries(SHAPE_PRESETS)){const o=document.createElement("option");o.value=id;o.textContent=p.name;built.append(o)}select.append(built);const saved=shapeStore();if(saved.length){const group=document.createElement("optgroup");group.label="Мои пресеты";for(const p of saved){const o=document.createElement("option");o.value=p.id;o.textContent=p.name;group.append(o)}select.append(group)}select.value=[...Object.keys(SHAPE_PRESETS),...saved.map(p=>p.id)].includes(previous)?previous:"classic";$("deleteShapePreset").disabled=!select.value.startsWith("user_")}
function cleanShapeProfile(input){if(!input||typeof input!=="object"||!Array.isArray(input.shapeBands)||input.shapeBands.length!==4)throw Error("shape");const bands=input.shapeBands.map((b)=>{const shape=SHAPE_OPTIONS.includes(b?.shape)?b.shape:"circle",color=/^#[0-9a-f]{6}$/i.test(b?.color||"")?b.color:"#334b2b",vb=Array.isArray(b?.customViewBox)&&b.customViewBox.length===4&&b.customViewBox.every(Number.isFinite)&&b.customViewBox[2]>0&&b.customViewBox[3]>0?b.customViewBox:[0,0,100,100];return {shape,size:clamp(Number(b?.size)||70,20,180),color,rotation:clamp(Number(b?.rotation)||0,-180,180),customPath:boundedShapePath(b?.customPath),customViewBox:vb}});const raw=Array.isArray(input.shapeThresholds)?input.shapeThresholds:[25,50,75],thresholds=raw.slice(0,3).map((v,i)=>clamp(Number(v)||[25,50,75][i],0,100)).sort((a,b)=>a-b);while(thresholds.length<3)thresholds.push([25,50,75][thresholds.length]);return {shape:SHAPE_OPTIONS.includes(input.shape)?input.shape:"circle",jitter:clamp(Number(input.jitter)||0,0,80),shapeDistribution:["uniform","radial","horizontal","vertical","random","wave","edge"].includes(input.shapeDistribution)?input.shapeDistribution:"uniform",shapeRotation:clamp(Number(input.shapeRotation)||0,-180,180),shapeThresholds:thresholds,shapeBands:bands,customShapePath:boundedShapePath(input.customShapePath),customShapeViewBox:Array.isArray(input.customShapeViewBox)&&input.customShapeViewBox.length===4&&input.customShapeViewBox.every(Number.isFinite)&&input.customShapeViewBox[2]>0&&input.customShapeViewBox[3]>0?input.customShapeViewBox:[0,0,100,100]}}
function applyShapeProfile(input,message="Shape Shifter загружен"){try{const profile=cleanShapeProfile(input);if(mode!=="shape")setMode("shape");const previous=cloneSettings(s);s.shape=profile.shape;s.jitter=profile.jitter;s.shapeDistribution=profile.shapeDistribution;s.shapeRotation=profile.shapeRotation;s.shapeThresholds=profile.shapeThresholds;s.shapeBands=profile.shapeBands;s.customShapePath=profile.customShapePath;s.customShapeViewBox=profile.customShapeViewBox;s.algorithm="shape";if(!saveWorkspaceSettings("shape")){s=previous;sync();render();return false}sync();render();say(message);return true}catch(err){say("Настройки Shape Shifter не распознаны");return false}}
function persistShapePreset(name,profile){const saved=shapeStore();if(saved.length>=50){say("Библиотека Shape Shifter заполнена (50 пресетов)");return null}const id="user_"+Date.now().toString(36)+"_"+Math.random().toString(36).slice(2,6),entry={id,name:(name||"Shape preset").trim().slice(0,48)||"Shape preset",profile:cleanShapeProfile(profile)},next=[entry,...saved];if(!store("tgrmlither-shape-presets",next))return null;renderShapePresetOptions();$("shapePresetSelect").value=id;$("deleteShapePreset").disabled=false;return entry}
function applyShapePreset(){const id=$("shapePresetSelect").value,entry=SHAPE_PRESETS[id]||shapeStore().find(p=>p.id===id),input=entry?.profile||entry;if(!input){say("Выберите пресет форм");return}try{const profile=cleanShapeProfile(input);if(mode!=="shape")setMode("shape");const previous=cloneSettings(s);Object.assign(s,profile,{algorithm:"shape"});if(!saveWorkspaceSettings("shape")){s=previous;sync();render();return}$("shapePresetSelect").value=id;$("deleteShapePreset").disabled=!id.startsWith("user_");sync();render();say("Пресет: "+entry.name)}catch(err){say("Не удалось применить пресет Shape Shifter")}}
function saveShapePreset(){const name=$("shapePresetName").value.trim();if(!name){say("Введите название пресета");$("shapePresetName").focus();return}const entry=persistShapePreset(name,shapeProfile());if(entry){$("shapePresetName").value="";say("Shape Shifter сохранён: "+entry.name)}}
function deleteShapePreset(){const id=$("shapePresetSelect").value,saved=shapeStore(),i=saved.findIndex(p=>p.id===id);if(i<0){say("Встроенные пресеты удалить нельзя");return}const name=saved[i].name,next=saved.filter(p=>p.id!==id);if(!store("tgrmlither-shape-presets",next))return;renderShapePresetOptions();say("Пресет удалён: "+name)}
function exportShapePreset(){const name=$("shapePresetName").value.trim()||SHAPE_PRESETS[$("shapePresetSelect").value]?.name||shapeStore().find(p=>p.id===$("shapePresetSelect").value)?.name||"Shape Shifter";download(new Blob([JSON.stringify({format:"tgrmlither-shape-preset",version:1,name,profile:shapeProfile()},null,2)],{type:"application/json"}),slug(name)+"-TGRMLither-shape.json");say("Пресет Shape Shifter экспортирован")}
async function importShapePreset(file){try{const doc=JSON.parse(await readLimitedText(file,MAX_IMPORT_JSON_BYTES,"Файл JSON-формы слишком большой")),profile=doc.profile||doc.shape||doc;cleanShapeProfile(profile);if(doc.name)persistShapePreset(String(doc.name).slice(0,48),profile);applyShapeProfile(profile,"Пресет Shape Shifter импортирован")}catch(err){say("Не удалось импортировать JSON-форму")}}
function encodeShareCode(prefix,data){const bytes=new TextEncoder().encode(JSON.stringify(data));let binary="";for(const b of bytes)binary+=String.fromCharCode(b);return prefix+btoa(binary).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"")}
function decodeShareCode(code,prefix){const raw=String(code||"").trim();if(raw.length>262144)throw Error("length");if(!raw.startsWith(prefix))throw Error("prefix");let b64=raw.slice(prefix.length).replace(/-/g,"+").replace(/_/g,"/");b64+="=".repeat((4-b64.length%4)%4);const binary=atob(b64),bytes=Uint8Array.from(binary,c=>c.charCodeAt(0));return JSON.parse(new TextDecoder().decode(bytes))}
async function copyText(text){try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(text);return true}}catch(err){}try{const el=document.createElement("textarea");el.value=text;el.style.position="fixed";el.style.opacity="0";document.body.append(el);el.select();const ok=document.execCommand("copy");el.remove();return !!ok}catch(err){return false}}
async function makeShapeCode(){const code=encodeShareCode("TGRMSHAPE1:",{format:"tgrmlither-shape-profile",version:1,profile:shapeProfile()});$("shapeShareCode").value=code;const copied=await copyText(code);say(copied?"Код формы скопирован — можно отправить другому пользователю":"Код создан в поле обмена")}
function applyShapeCode(){try{const doc=decodeShareCode($("shapeShareCode").value,"TGRMSHAPE1:");if(doc.format!=="tgrmlither-shape-profile"||doc.version!==1)throw Error("format");applyShapeProfile(doc.profile,"Код Shape Shifter применён")}catch(err){say("Код формы неверный или повреждён")}}
function bindShapePresetControls(){renderShapePresetOptions();$("shapePresetSelect").onchange=()=>{$("deleteShapePreset").disabled=!$("shapePresetSelect").value.startsWith("user_")};$("applyShapePreset").onclick=applyShapePreset;$("saveShapePreset").onclick=saveShapePreset;$("deleteShapePreset").onclick=deleteShapePreset;$("exportShapePreset").onclick=exportShapePreset;$("importShapePreset").onclick=()=>$("shapePresetInput").click();$("shapePresetInput").onchange=async e=>{const file=e.target.files[0];if(file)await importShapePreset(file);e.target.value=""};$("makeShapeCode").onclick=makeShapeCode;$("applyShapeCode").onclick=applyShapeCode}

function colors(){let base=(s.colorMode==="source"?(s.customColors||pal.custom.c):(pal[s.palette]||pal.moss).c).map(hex).sort((a,b)=>lumin(...a)-lumin(...b));if(s.colorMode==="mono")base=[[0,0,0],[255,255,255]];if(s.colorMode==="duo")base=[base[0],base[base.length-1]];const count=s.colorMode==="duo"?2:clamp(Number(s.levels)||4,2,16);if(count===base.length)return base;const result=[];for(let i=0;i<count;i++){const pos=i*(base.length-1)/(count-1),lo=Math.floor(pos),hi=Math.min(base.length-1,Math.ceil(pos)),t=pos-lo;result.push(base[lo].map((v,k)=>Math.round(v*(1-t)+base[hi][k]*t)))}return result}
/*__ENGINE_SHARED__*/
function updateGlyphPreview(){const el=$("glyphPreview");if(el)el.textContent=Array.from(asciiSets[$("asciiSet")?.value||"classic"]||asciiSets.classic).slice(0,38).join(" ");}
function drawDemo(){let c=document.createElement("canvas");c.width=960;c.height=620;let x=c.getContext("2d"),g=x.createLinearGradient(0,0,960,620);g.addColorStop(0,"#192a24");g.addColorStop(.5,"#8ca28b");g.addColorStop(1,"#111c1a");x.fillStyle=g;x.fillRect(0,0,960,620);let sky=x.createLinearGradient(0,0,0,420);sky.addColorStop(0,"#8ba68a");sky.addColorStop(1,"#d6ce9e");x.fillStyle=sky;x.fillRect(0,0,960,420);x.fillStyle="#f3e3ab";x.beginPath();x.arc(690,190,91,0,7);x.fill();x.fillStyle="#c1bf8b";x.beginPath();x.moveTo(0,390);x.lineTo(140,250);x.lineTo(265,375);x.lineTo(390,220);x.lineTo(585,420);x.closePath();x.fill();x.fillStyle="#576e56";x.beginPath();x.moveTo(0,440);x.lineTo(230,310);x.lineTo(390,440);x.lineTo(560,295);x.lineTo(790,450);x.lineTo(960,330);x.lineTo(960,620);x.lineTo(0,620);x.closePath();x.fill();x.fillStyle="#243e33";x.beginPath();x.moveTo(0,500);x.lineTo(230,385);x.lineTo(420,520);x.lineTo(620,390);x.lineTo(960,530);x.lineTo(960,620);x.lineTo(0,620);x.closePath();x.fill();x.fillStyle="#d7dcaa";x.beginPath();x.moveTo(410,620);x.lineTo(590,400);x.lineTo(635,400);x.lineTo(530,620);x.closePath();x.fill();for(let i=0;i<34;i++){x.fillStyle=["#101b17","#263b2b","#3c5738"][i%3];x.fillRect(i*29,540+(i%4)*12,20,82-(i%4)*6)}return c}
function imageResizeMessage(c){return c&&c.tgrmlitherDownscaled?"Изображение уменьшено для стабильной обработки: "+c.tgrmlitherOriginalWidth+" × "+c.tgrmlitherOriginalHeight+" → "+c.width+" × "+c.height+" px":""}
function canvasFromImage(image){const ow=Math.floor(Number(image.naturalWidth||image.videoWidth||image.width)||0),oh=Math.floor(Number(image.naturalHeight||image.videoHeight||image.height)||0);if(!ow||!oh)throw Error("У изображения нет допустимых размеров");const scale=Math.min(1,Math.sqrt(MAX_SOURCE_PIXELS/(ow*oh)),MAX_SOURCE_EDGE/ow,MAX_SOURCE_EDGE/oh),w=Math.max(1,Math.floor(ow*scale)),h=Math.max(1,Math.floor(oh*scale)),c=document.createElement("canvas");c.width=w;c.height=h;const ctx=c.getContext("2d",{willReadFrequently:true});if(!ctx)throw Error("Не удалось выделить память для изображения");ctx.imageSmoothingEnabled=scale<1;ctx.imageSmoothingQuality="high";ctx.drawImage(image,0,0,w,h);c.tgrmlitherDownscaled=w<ow||h<oh;c.tgrmlitherOriginalWidth=ow;c.tgrmlitherOriginalHeight=oh;return c}
const WORKER_PIXEL_THRESHOLD=786432,WORKER_REQUEST_TIMEOUT_MS=120000;
let workerRequestTimeoutMs=WORKER_REQUEST_TIMEOUT_MS;
let processingWorker=null,processingWorkerFailed=false,processingWorkerRequestSeq=0,processingWorkerPending=new Map();
let processingSourceSeq=0,processingSourceId=0,processingSourceReadyId=0,processingSourcePending=false,processingSourceCanvasCopy=null;
let previewRevision=0,previewWorkerBusy=false,pendingWorkerPreview=null,previewWaiters=[];
let videoWorkerBusy=false,videoFrameRevision=0,videoFrameQueued=false;

function shouldUseProcessingWorker(image){
 return !!image&&Number(image.width||0)*Number(image.height||0)>=WORKER_PIXEL_THRESHOLD;
}
function paletteColorsFor(cfg){
 const sourceColors=cfg?.colorMode==="source"&&Array.isArray(cfg.customColors)?cfg.customColors.filter(color=>typeof color==="string"&&/^#[0-9a-f]{6}$/i.test(color)).slice(0,16):[];
 const palette=pal[cfg?.palette]||pal.moss;
 return (sourceColors.length>=2?sourceColors:(palette?.c||pal.moss.c)).map(color=>typeof color==="string"?color:"#"+color.map(v=>Math.round(v).toString(16).padStart(2,"0")).join(""));
}
function initProcessingWorker(){
 if(processingWorker||processingWorkerFailed)return !!processingWorker;
 if(typeof Worker!=="function"||typeof OffscreenCanvas!=="function"||typeof createImageBitmap!=="function")return false;
 try{
  processingWorker=new Worker(new URL("./processing-worker.js",document.baseURI));
  processingWorker.onmessage=event=>{
   const data=event.data||{},pending=processingWorkerPending.get(data.id);
   mergeWorkerResourceMetrics(data.workerResources);
   if(!pending){closeImageBitmap(data.bitmap);return}
   clearTimeout(pending.timer);
   processingWorkerPending.delete(data.id);
   if(data.type==="error")pending.reject(new Error(data.message||"Фоновая обработка не удалась"));
   else pending.resolve(data);
  };
  processingWorker.onerror=event=>{
   event.preventDefault?.();
   disableProcessingWorker(new Error(event.message||"Ошибка фонового потока"));
   if(src)render();
  };
  processingWorker.onmessageerror=()=>{
   disableProcessingWorker(new Error("Не удалось прочитать ответ фонового потока"));
   if(src)render();
  };
  document.body.dataset.processingWorker="available";
  return true;
 }catch(error){
  processingWorker=null;
  document.body.dataset.processingWorker="unavailable";
  return false;
 }
}
function workerRequest(message,transfer=[],timeoutMs=workerRequestTimeoutMs){
 return new Promise((resolve,reject)=>{
  if(!processingWorker){
   if(Array.isArray(transfer))transfer.forEach(item=>closeImageBitmap(item));
   reject(new Error("Фоновый обработчик недоступен"));return;
  }
  const id=++processingWorkerRequestSeq;
  const timeout=Math.max(100,Number(timeoutMs)||workerRequestTimeoutMs);
  const pending={resolve,reject,timer:0};
  pending.timer=setTimeout(()=>{
   if(!processingWorkerPending.has(id))return;
   processingWorkerPending.delete(id);
   const error=new Error("Фоновая обработка не ответила за "+Math.ceil(timeout/1000)+" с");
   reject(error);
   disableProcessingWorker(error);
  },timeout);
  processingWorkerPending.set(id,pending);
  try{
   processingWorker.postMessage({...message,id},transfer);
   if(Array.isArray(transfer)&&typeof ImageBitmap!=="undefined")resourceMetrics.imageBitmapsTransferred+=transfer.filter(item=>item instanceof ImageBitmap).length;
  }catch(error){clearTimeout(pending.timer);processingWorkerPending.delete(id);if(Array.isArray(transfer))transfer.forEach(item=>closeImageBitmap(item));reject(error)}
 });
}
function createWorkerBitmap(image){
 return new Promise((resolve,reject)=>{
  let settled=false;
  const timeout=workerRequestTimeoutMs;
  const timer=setTimeout(()=>{settled=true;reject(new Error("Подготовка изображения для фоновой обработки превысила лимит времени"))},timeout);
  Promise.resolve().then(()=>createImageBitmap(image)).then(bitmap=>{
   if(settled){closeImageBitmap(bitmap,{late:true});return}
   settled=true;clearTimeout(timer);resourceMetrics.imageBitmapsCreated++;resolve(bitmap);
  },error=>{
   if(settled)return;
   settled=true;clearTimeout(timer);reject(error);
  });
 });
}
function disableProcessingWorker(error){
 processingWorkerFailed=true;
 const worker=processingWorker;processingWorker=null;
 try{worker?.terminate()}catch(e){}
 const reason=error||new Error("Фоновый обработчик остановлен");
 for(const pending of processingWorkerPending.values()){
  clearTimeout(pending.timer);
  pending.reject(reason);
 }
 processingWorkerPending.clear();
 processingSourceId=0;processingSourceReadyId=0;processingSourcePending=false;
 pendingWorkerPreview=null;previewWorkerBusy=false;
 document.body.dataset.processingWorker="failed";
 document.body.dataset.processingEngine="main";
 document.body.dataset.processingPending="false";
 mergeWorkerResourceMetrics({sourceCount:0,sourcePixels:0});
 const waiters=previewWaiters.splice(0);waiters.forEach(resolve=>resolve());
}
function setProcessingSource(image){
 const previousId=processingSourceId,id=++processingSourceSeq;
 processingSourceCanvasCopy=null;
 processingSourceId=0;processingSourceReadyId=0;processingSourcePending=false;
 if(!processingWorker||!shouldUseProcessingWorker(image)){
  if(processingWorker&&previousId)workerRequest({type:"clear-source",sourceId:previousId}).catch(()=>{});
  return;
 }
 processingSourceId=id;processingSourcePending=true;
 const bitmapPromise=createWorkerBitmap(image);
 processingSourceCanvasCopy=bitmapPromise.then(()=>true,()=>false);
 bitmapPromise.then(bitmap=>{
  if(id!==processingSourceId){closeImageBitmap(bitmap,{late:true});return null}
  return workerRequest({type:"set-source",sourceId:id,bitmap},[bitmap]);
 }).then(result=>{
  if(!result||id!==processingSourceId)return;
  processingSourceReadyId=id;processingSourcePending=false;
  dispatchWorkerPreview();
 }).catch(error=>{
  if(id!==processingSourceId)return;
  processingSourcePending=false;
  disableProcessingWorker(error);
  if(src)render();
 });
}
function setProcessingPending(pending){
 document.body.dataset.processingPending=String(!!pending);
 const status=$("fileStatus");
 if(status&&pending){status.textContent="Обработка в фоновом потоке…";status.dataset.state="processing"}
}
function settleProcessingPreview(){
 setProcessingPending(false);
 if(src)refresh();
 const waiters=previewWaiters.splice(0);waiters.forEach(resolve=>resolve());
}
function waitForProcessingPreview(){
 if(document.body.dataset.processingPending!=="true")return Promise.resolve();
 return new Promise(resolve=>previewWaiters.push(resolve));
}
function queueWorkerPreview(cfg,renderMode,signature,revision){
 pendingWorkerPreview={
  cfg:cloneSettings(cfg),renderMode,signature,revision,sourceId:processingSourceId,
  paletteColors:paletteColorsFor(cfg)
 };
 dispatchWorkerPreview();
}
function dispatchWorkerPreview(){
 if(!processingWorker||previewWorkerBusy||!pendingWorkerPreview)return;
 const request=pendingWorkerPreview;
 if(!request.sourceId||processingSourceReadyId!==request.sourceId)return;
 pendingWorkerPreview=null;previewWorkerBusy=true;
 workerRequest({
  type:"render",kind:request.renderMode,sourceId:request.sourceId,
  cfg:request.cfg,paletteColors:request.paletteColors,renderRevision:request.revision
 }).then(result=>{
  previewWorkerBusy=false;
  const current=request.revision===previewRevision&&request.sourceId===processingSourceId&&
   request.renderMode===mode&&request.signature===JSON.stringify(s)&&!original;
  if(current){
   if(typeof result.ascii==="string")ascii=result.ascii;
   drawRenderedImage(result.bitmap,request.cfg,request.renderMode,result);
   settleProcessingPreview();
  }else closeImageBitmap(result.bitmap);
  if(pendingWorkerPreview)dispatchWorkerPreview();
 }).catch(error=>{
  previewWorkerBusy=false;
  if(pendingWorkerPreview)pendingWorkerPreview=null;
  disableProcessingWorker(error);
  if(src)render();
 });
}
function drawRenderedImage(image,cfg,renderMode,metadata=null){
 if(canvasRecoveryActive){closeImageBitmap(image);return false}
 try{
  const width=Number(metadata?.width||image.width),height=Number(metadata?.height||image.height);
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<1||height<1)throw new Error("Некорректный размер результата");
  const resized=out.width!==width||out.height!==height;
  if(out.width!==width)out.width=width;
  if(out.height!==height)out.height=height;
  const context=out.getContext("2d");
  if(!context)throw new Error("Canvas 2D context unavailable");
  if(!resized)context.clearRect(0,0,width,height);
  context.drawImage(image,0,0);
  out.style.imageRendering=["floyd","atkinson","bayer2","bayer4","bayer8","pixel"].includes(cfg.algorithm)?"pixelated":"auto";
  updateRenderControls(cfg,renderMode,metadata);
  return true;
 }finally{closeImageBitmap(image)}
}
function updateRenderControls(cfg,renderMode,metadata=null){
 const asciiWarning=$("asciiLimitWarning");
 if(asciiWarning){
  const limited=renderMode==="script"&&!!(metadata?.asciiRowsLimited||metadata?.tgrmlitherAsciiRowsLimited);
  asciiWarning.classList.toggle("hidden",!limited);
  if(limited){
   const rows=metadata?.asciiRows||metadata?.tgrmlitherAsciiRows||0;
   const natural=metadata?.asciiNaturalRows||metadata?.tgrmlitherAsciiNaturalRows||0;
   asciiWarning.textContent="Очень вытянутое изображение: сетка ограничена до "+rows+" строк (естественная высота — "+natural+"), чтобы сохранить отзывчивость редактора.";
  }
 }
 $("asciiText").textContent=ascii;$("asciiDetails").classList.toggle("hidden",renderMode!=="script");
 $("shapeControl").classList.toggle("hidden",renderMode!=="shape");$("asciiControl").classList.toggle("hidden",renderMode!=="script");
 $("glitchDepthControl").classList.toggle("hidden",!String(cfg.algorithm).startsWith("glitch_"));
 const showSerpentine=!!diffusionKernels[cfg.algorithm]||cfg.algorithm==="ostromoukhov";
 $("serpentineControl").classList.toggle("hidden",!showSerpentine);$("serpentineHint").classList.toggle("hidden",!showSerpentine);
 const hasPatterns=patternAlgorithms.includes(cfg.algorithm)||(cfg.algorithmLayers||[]).some(layer=>patternAlgorithms.includes(layer.algorithm));
 $("patternAngleControl").classList.toggle("hidden",!hasPatterns);
 $("patternShapeControl").classList.toggle("hidden",cfg.algorithm!=="halftone"&&!(cfg.algorithmLayers||[]).some(layer=>layer.algorithm==="halftone"));
 $("markScaleControl").classList.toggle("hidden",!hasPatterns||renderMode==="video"||renderMode==="script");
 $("blendControl").classList.toggle("hidden",!["editor","shape","batch"].includes(renderMode));
 $("smoothingControl").classList.toggle("hidden",["video","script","presets"].includes(renderMode));
 refresh();zoom();updateCompareUI();updateFavoriteButton();bindExactRangeInputs();scheduleHistorySnapshot();
}
function loadImage(c,n,isDemo=false){
 if(animationExporting){say("Сначала завершите или отмените экспорт анимации");return false}
 if(animationPlaying)animationStopPlayback(true);
 else if(animationScrubPreviewed&&animationScrubBase){s=cloneSettings(animationScrubBase);animationScrubPreviewed=false;animationPreviewFrame=null;animationCurrentMs=0;sync();render();animationRefreshUI()}
 const previousSource=src,previousSourceCopy=processingSourceCanvasCopy;
 src=c;srcName=n||"image";demo=isDemo;original=false;resultDirty=false;lastExported=false;lastRenderedSignature="";hasRendered=false;compareEnabled=false;
 setProcessingSource(c);
 if(previousSource&&previousSource!==c){
  const releasePrevious=()=>releaseCanvasBuffer(previousSource,{source:true});
  if(previousSourceCopy)previousSourceCopy.then(releasePrevious,releasePrevious);else releasePrevious();
 }
 $("empty").style.display="none";out.style.display="block";$("toggleOriginal").textContent="◉ Показать оригинал";refresh();render();
 say(isDemo?"Демо-изображение готово":imageResizeMessage(c)||"Изображение загружено");
}
function refresh(){if(!src)return;$("filename").textContent=srcName+" / "+src.width+" × "+src.height;$("dimensions").textContent=src.width+" × "+src.height+" px";$("statAlgorithm").textContent=labels[s.algorithm]||s.algorithm;$("statPalette").textContent=(pal[s.palette]||pal.moss).name;$("statScale").textContent="×"+s.scale;const status=$("fileStatus");if(status){status.textContent=resultDirty?"Есть изменения":demo?"Демо-пример":lastExported?"Результат экспортирован":"Исходный файл";status.dataset.state=resultDirty?"dirty":demo?"demo":lastExported?"exported":"source"}}
function queueRender(){if(mode==="live"){if(liveStream)renderLiveFrame();return}if(renderFrame)return;renderFrame=requestAnimationFrame(()=>{renderFrame=0;render()})}
function renderImmediate(){
 if(renderFrame){cancelAnimationFrame(renderFrame);renderFrame=0}
 if(!src)return;
 if(canvasRecoveryActive){setProcessingPending(false);return}
 const signature=JSON.stringify(s);
 if(hasRendered&&signature!==lastRenderedSignature){resultDirty=true;lastExported=false}
 lastRenderedSignature=signature;hasRendered=true;
 const cfg=cloneSettings(s);if(animationPreviewActive){cfg.temporalPhase=animationCurrentMs/1000;cfg.temporalSeed=Math.floor(animationCurrentMs*animationClip.fps/1000)+1}const renderMode=mode,revision=++previewRevision;
 if(original){
  pendingWorkerPreview=null;document.body.dataset.processingEngine="main";
  drawRenderedImage(src,cfg,renderMode,null);settleProcessingPreview();
  if(renderMode==="video")renderVideoFrame();
  return;
 }
 if(processingWorker&&processingSourceId&&shouldUseProcessingWorker(src)){
  document.body.dataset.processingEngine="worker";
  setProcessingPending(true);
  updateRenderControls(cfg,renderMode,null);
  setProcessingPending(true);
  queueWorkerPreview(cfg,renderMode,signature,revision);
  if(renderMode==="video")renderVideoFrame();
  return;
 }
 pendingWorkerPreview=null;document.body.dataset.processingEngine="main";
 let canvas=null;
 try{
  canvas=renderProcessingCanvas(src,cfg,renderMode);
  document.body.dataset.processingError="false";
  drawRenderedImage(canvas,cfg,renderMode,canvas);
 }catch(error){
  document.body.dataset.processingError="true";
  settleProcessingPreview();
  say("Не удалось обработать изображение. Предыдущий результат сохранён.");
  return;
 }finally{releaseCanvasBuffer(canvas)}
 settleProcessingPreview();
 if(renderMode==="video")renderVideoFrame();
}
function render(){if(mode==="live"){if(liveStream)renderLiveFrame();return}if(animationPlaying||animationExporting||animationPreviewActive||previewBehaviour==="live"){if(previewRenderTimer){clearTimeout(previewRenderTimer);previewRenderTimer=0}renderImmediate();return}if(previewRenderTimer)clearTimeout(previewRenderTimer);const delay=previewBehaviour==="still"?180:48;previewRenderTimer=setTimeout(()=>{previewRenderTimer=0;renderImmediate()},delay)}
function zoom(){if($("zoom").value==="fit"){out.style.width="auto";out.style.height="auto";out.style.maxWidth="100%";out.style.maxHeight="100%"}else{let z=Number($("zoom").value)/100;out.style.maxWidth="none";out.style.maxHeight="none";out.style.width=Math.round(out.width*z)+"px";out.style.height=Math.round(out.height*z)+"px"}updateCompareUI()}
function replaceLostCanvas(canvas){
 if(!canvas?.parentNode)return null;
 const replacement=document.createElement("canvas");
 for(const attribute of Array.from(canvas.attributes))replacement.setAttribute(attribute.name,attribute.value);
 replacement.width=canvas.width;replacement.height=canvas.height;
 replacement.style.cssText=canvas.style.cssText;
 canvas.replaceWith(replacement);
 replacement.removeAttribute("data-recovery-bound");
 if(canvas===out)out=replacement;
 bindCanvasRecoveryEvents(replacement);
 return replacement;
}
function finishCanvasRecovery(status="restored"){
 clearTimeout(canvasRecoveryTimer);canvasRecoveryTimer=0;
 canvasRecoveryActive=false;
 document.body.dataset.canvasRecovery="idle";
 document.body.dataset.canvasRecoveryResult=status;
 setProcessingPending(false);
 if(src)queueRender();
}
function bindCanvasRecoveryEvents(canvas){
 if(!canvas||canvas.dataset.recoveryBound==="true")return;
 canvas.dataset.recoveryBound="true";
 canvas.addEventListener("contextlost",event=>{
  try{event.preventDefault()}catch(error){}
  if(canvas===out){
   if(canvasRecoveryActive)return;
   canvasRecoveryActive=true;
   document.body.dataset.canvasRecovery="recovering";
   setProcessingPending(false);
   say("Графический контекст потерян. Пытаемся восстановить предпросмотр…");
   clearTimeout(canvasRecoveryTimer);
   canvasRecoveryTimer=setTimeout(()=>{
    if(!canvasRecoveryActive||canvas!==out)return;
    const replacement=replaceLostCanvas(canvas);
    if(!replacement)return;
    finishCanvasRecovery("recreated");
    say("Полотно предпросмотра пересоздано. Обработка продолжена.");
   },canvasRecoveryTimeoutMs);
  }else if(canvas.id==="beforeOutput"){
   clearTimeout(beforeCanvasRecoveryTimer);
   beforeCanvasRecoveryTimer=setTimeout(()=>{
    if(canvas.isConnected&&canvas.id==="beforeOutput"){
     replaceLostCanvas(canvas);updateCompareUI();
    }
   },canvasRecoveryTimeoutMs);
  }
 },{passive:false});
 canvas.addEventListener("contextrestored",()=>{
  if(canvas===out&&canvasRecoveryActive){
   finishCanvasRecovery("restored");
   say("Графический контекст восстановлен");
  }else if(canvas.id==="beforeOutput"){
   clearTimeout(beforeCanvasRecoveryTimer);beforeCanvasRecoveryTimer=0;
   updateCompareUI();
  }
 });
}
function bindCanvasRecovery(){
 bindCanvasRecoveryEvents(out);
 bindCanvasRecoveryEvents($("beforeOutput"));
 document.body.dataset.canvasRecovery="idle";
}

function syncExactRangeInputs(){
 for(const range of document.querySelectorAll("#inspector input[type=range]"))if(range._exactNumber)range._exactNumber.value=range.value;
}
function bindExactRangeInputs(){
 for(const range of document.querySelectorAll("#inspector input[type=range]")){
  if(range.dataset.exactInput==="true")continue;
  const field=range.closest(".field"),top=field?.querySelector(".fieldtop");
  if(!top)continue;
  const number=document.createElement("input");number.type="number";number.className="range-number";
  if(range.min!=="")number.min=range.min;if(range.max!=="")number.max=range.max;
  number.step=range.step||"1";number.value=range.value;number.setAttribute("aria-label",(top.querySelector("label")?.textContent||range.id||"Параметр")+" — точное значение");
  const output=top.querySelector("output");top.insertBefore(number,output||null);
  range._exactNumber=number;range.dataset.exactInput="true";
  range.addEventListener("input",()=>{number.value=range.value});
  number.addEventListener("change",()=>{
   const min=Number(range.min||0),max=Number(range.max||100),step=range.step==="any"?0:Number(range.step||1);
   let value=clamp(Number(number.value)||0,min,max);
   if(step>0)value=min+Math.round((value-min)/step)*step;
   value=clamp(value,min,max);number.value=String(value);range.value=String(value);
   range.dispatchEvent(new Event("input",{bubbles:true}));range.dispatchEvent(new Event("change",{bubbles:true}));
  });
 }
 syncExactRangeInputs();
}
const ALGORITHM_HINTS={
 diffusion:"Диффузия ошибки: плавные переходы и зерно из точек. Попробуйте «Размер ячейки» и «Глубину палитры».",
 ordered:"Упорядоченный дизеринг: ровный графичный узор сеткой. Хорош для пиксель-арта, постеров и печати.",
 pattern:"Паттерн-дизеринг: изображение собирается из штрихов и точек. Настройте угол и форму точки ниже.",
 glitch:"Глитч-эффект: цифровые сдвиги, полосы и цветовые искажения. Усильте эффект параметром «Глубина».",
 special:"Специальный режим: CMYK, порог, постеризация, контуры и другие выразительные эффекты.",
 pixel:"Pixel Poster: крупные пиксели без мелкой детализации. Удобно для ретро-иконок и стикеров.",
 atkinson:"светлее и контрастнее классики — выразительно для портретов и графики.",
 ostromoukhov:"переменная диффузия ошибки: коэффициенты зависят от яркости пикселя — мягче градиенты и меньше полос.",
 riemersma:"диффузия по кривой Гильберта: ошибка распределяется вдоль пространственной кривой — живописная зернистая текстура.",
 bayer32:"Bayer 32×32: крупная упорядоченная матрица — деликатные градиенты без «лестницы».",
 blueNoise64:"Blue Noise 64×64 · Void-and-Cluster: большой тайл синего шума — органичное зерно без видимых повторов и с плавными переходами.",
 yliluoma1:"Yliluoma Mix 1: смешивает пары цветов палитры по матрице 4×4 — оттенков больше, чем в самой палитре.",
 yliluoma2:"Yliluoma Mix 2: смешивает до трёх цветов палитры по матрице 8×8 — богатые полутона и плавные переходы.",
 halftone:"печатные точки, как в газетах и комиксах — регулируйте угол и форму точки ниже.",
 glitch_jpeg:"артефакты сжатия — блоки и цветовые сдвиги.",
 special_cmyk:"имитация печати четырьмя красками — настройте DPI и точку в «Экспорте»."
};
function algorithmFamily(key){
 if(key==="pixel")return"pixel";
 if(String(key).startsWith("glitch_"))return"glitch";
 if(String(key).startsWith("special_"))return"special";
 if(["bayer2","bayer4","bayer8","bayer16","bayer32","blueNoise","blueNoise64","clustered4","clustered8","beehive","yliluoma1","yliluoma2"].includes(key))return"ordered";
 if(["halftone","crosshatch","diagonal","waves","concentric","lines","modulation","spiral"].includes(key))return"pattern";
 return"diffusion";
}
function updateAlgorithmHint(){
 const node=$("algorithmHint");if(!node)return;
 const key=["shape","ascii"].includes(s.algorithm)?"bayer4":s.algorithm,label=labels[key]||key,hint=ALGORITHM_HINTS[key]||ALGORITHM_HINTS[algorithmFamily(key)];
 node.textContent=label+" — "+hint;
}
function updateExportFormatUI(){
 const format=$("exportFormat").value,quality=$("exportJpegSettings"),scaleNode=$("exportScaleSettings"),raster=["png","jpeg","webp"].includes(format);
 if(quality)quality.classList.toggle("hidden",format!=="jpeg");
 if(scaleNode)scaleNode.classList.toggle("hidden",!raster);
 document.querySelectorAll("#exportQuickFormats [data-export-format]").forEach(button=>{
  const target=button.dataset.exportFormat,active=format===target||(target==="svgColor"&&String(format).startsWith("svg"));
  button.setAttribute("aria-pressed",String(active));
 });
 const scale=raster?clamp(Math.round(Number($("exportScale")?.value)||1),1,8):1;
 const summaries={
  png:"PNG · сохраняет альфа-канал, если он есть в результате.",
  jpeg:"JPEG · качество можно настроить ниже. Прозрачность не поддерживается форматом.",
  webp:"WebP · компактный формат для веба; прозрачность сохраняется.",
  svgColor:"SVG · векторная трассировка сетки пикселей. Детализация доступна в расширенных настройках.",
  svgBlack:"SVG чёрно-белый · порог трассировки настраивается в расширенных параметрах.",
  svgCmyk:"CMYK · будут сохранены четыре подписанные цветоделённые пластины.",
  project:"Проект JSON · исходное изображение и настройки для продолжения редактирования.",
  copy:"Буфер обмена · копируется обработанное изображение."
 };
 const scaled=raster&&src&&out?" → "+(out.width*scale)+" × "+(out.height*scale)+" px (масштаб "+scale+"×)":"";
 $("exportSummary").textContent=(src?srcName+" · "+src.width+" × "+src.height+" px. ":"")+(summaries[format]||"Экспорт выполняется локально, без загрузки изображения на сервер.")+scaled;
}

function historySnapshot(){return {mode,settings:cloneSettings(s)}}
function updateHistoryButtons(){const u=$("undo"),r=$("redo");if(u)u.disabled=!historyPast.length;if(r)r.disabled=!historyFuture.length}
function recordHistorySnapshot(){
 if(restoringHistory)return;
 const next=historySnapshot(),signature=JSON.stringify(next);
 if(signature===historyCurrentSignature){updateHistoryButtons();return}
 const hadSnapshot=!!historyCurrent;
 if(historyCurrent)historyPast.push(historyCurrent);
 historyCurrent=next;historyCurrentSignature=signature;historyFuture=[];
 if(historyPast.length>80)historyPast.shift();
 updateHistoryButtons();
 if(hadSnapshot)quickStartComplete("style");
}
function scheduleHistorySnapshot(){if(restoringHistory)return;clearTimeout(historyTimer);historyTimer=setTimeout(recordHistorySnapshot,240)}
function restoreHistorySnapshot(snapshot){
 if(!snapshot)return;
 restoringHistory=true;clearTimeout(historyTimer);
 if(WORKSPACE_NAMES.includes(snapshot.mode)){workspaceSettings[snapshot.mode]=cloneSettings(snapshot.settings);store("tgrmlithering-workspaces",workspaceSettings)}
 if(snapshot.mode!==mode)setMode(snapshot.mode);
 s=cloneSettings(snapshot.settings);
 if(WORKSPACE_NAMES.includes(mode)){workspaceSettings[mode]=cloneSettings(s);store("tgrmlithering-workspaces",workspaceSettings)}
 sync();render();
 historyCurrent=historySnapshot();historyCurrentSignature=JSON.stringify(historyCurrent);
 restoringHistory=false;updateHistoryButtons();
}
function undoAction(){clearTimeout(historyTimer);recordHistorySnapshot();if(!historyPast.length||!historyCurrent)return;historyFuture.push(historyCurrent);const previous=historyPast.pop();restoreHistorySnapshot(previous);say("Изменение отменено")}
function redoAction(){clearTimeout(historyTimer);recordHistorySnapshot();if(!historyFuture.length||!historyCurrent)return;historyPast.push(historyCurrent);const next=historyFuture.pop();restoreHistorySnapshot(next);say("Изменение повторено");updateHistoryButtons()}
function markResultExported(){resultDirty=false;lastExported=true;refresh()}
function updateCompareUI(){
 const before=$("beforeOutput"),divider=$("compareDivider"),wrap=$("canvaswrap"),toggle=$("compareToggle"),controls=$("compareControls");
 if(!before||!divider||!wrap||!toggle||!controls)return;
 const visible=compareEnabled&&!original&&mode==="editor"&&!!src;
 before.classList.toggle("hidden",!visible);divider.classList.toggle("hidden",!visible);
 controls.classList.toggle("hidden",!(compareEnabled&&mode==="editor"));toggle.classList.toggle("hidden",mode!=="editor");
 toggle.setAttribute("aria-pressed",String(compareEnabled));toggle.textContent=compareEnabled?"× Закрыть сравнение":"↔ До / после";
 const range=$("compareRange"),value=$("compareValue");if(range)range.value=String(comparePosition);if(value)value.textContent=comparePosition+"%";
 if(!visible||!src)return;
 if(before.width!==src.width||before.height!==src.height){before.width=src.width;before.height=src.height}
 const context=before.getContext("2d");if(context){context.clearRect(0,0,before.width,before.height);context.drawImage(src,0,0)}
 const r=out.getBoundingClientRect(),w=wrap.getBoundingClientRect();
 if(r.width&&r.height){
  before.style.left=(r.left-w.left)+"px";before.style.top=(r.top-w.top)+"px";
  before.style.width=r.width+"px";before.style.height=r.height+"px";
  before.style.setProperty("--compare-position",comparePosition+"%");
  divider.style.left=(r.left-w.left+r.width*comparePosition/100-1)+"px";
  divider.style.top=(r.top-w.top)+"px";divider.style.height=r.height+"px";
 }
}
function renderAlgorithmOptions(){
 const select=$("algorithm");if(!select)return;
 const query=($("algorithmSearch")?.value||"").trim().toLocaleLowerCase();
 const catalog=select._tgrmCatalog||(select._tgrmCatalog=Array.from(select.querySelectorAll("option")).map(o=>({value:o.value,label:o.textContent,group:o.parentElement?.tagName==="OPTGROUP"?o.parentElement.label:""})));
 const visible=catalog.filter(item=>(!query||item.label.toLocaleLowerCase().includes(query)||item.group.toLocaleLowerCase().includes(query))&&(!showFavoritesOnly||algorithmFavorites.includes(item.value)));
 const current=catalog.find(item=>item.value===s.algorithm);
 const list=visible.some(item=>item.value===s.algorithm)?visible:(current?[current,...visible.filter(item=>item.value!==s.algorithm)]:visible);
 select.innerHTML="";
 let activeGroup=null,groupNode=null;
 for(const item of list){
  let parent=select;
  if(item.group){
   if(activeGroup!==item.group){groupNode=document.createElement("optgroup");groupNode.label=item.group;select.append(groupNode);activeGroup=item.group}
   parent=groupNode;
  }else{activeGroup=null;groupNode=null}
  const option=document.createElement("option");option.value=item.value;option.textContent=item.label;parent.append(option);
 }
 if(!list.length){const option=document.createElement("option");option.disabled=true;option.textContent="Нет алгоритмов в избранном";select.append(option)}
 select.disabled=!list.length;select.value=s.algorithm;
 updateFavoriteButton();
}
function updateFavoriteButton(){const button=$("favoriteAlgorithm");if(!button)return;const active=algorithmFavorites.includes(s.algorithm);button.textContent=active?"★":"☆";button.setAttribute("aria-pressed",String(active));button.title=active?"Убрать алгоритм из избранного":"Добавить текущий алгоритм в избранное"}
function initAlgorithmSearch(){
 const select=$("algorithm");select._tgrmCatalog=Array.from(select.querySelectorAll("option")).map(o=>({value:o.value,label:o.textContent,group:o.parentElement?.tagName==="OPTGROUP"?o.parentElement.label:""}));
 const saved=loadStore("tgrmlither-favorite-algorithms",[]);algorithmFavorites=Array.isArray(saved)?[...new Set(saved.filter(v=>select._tgrmCatalog.some(o=>o.value===v)))]:[];
 $("algorithmSearch").addEventListener("input",renderAlgorithmOptions);
 $("algorithmFavoritesOnly").onclick=()=>{
  if(!algorithmFavorites.length){say("Сначала добавьте алгоритмы в избранное кнопкой ☆");return}
  showFavoritesOnly=!showFavoritesOnly;$("algorithmFavoritesOnly").setAttribute("aria-pressed",String(showFavoritesOnly));$("algorithmFavoritesOnly").textContent=showFavoritesOnly?"Все алгоритмы":"Избранное";renderAlgorithmOptions();
 };
 $("favoriteAlgorithm").onclick=()=>{
  if(algorithmFavorites.includes(s.algorithm))algorithmFavorites=algorithmFavorites.filter(v=>v!==s.algorithm);else algorithmFavorites.push(s.algorithm);
  if(!store("tgrmlither-favorite-algorithms",algorithmFavorites))return;renderAlgorithmOptions();say(algorithmFavorites.includes(s.algorithm)?"Добавлено в избранное":"Удалено из избранного");
 };
 renderAlgorithmOptions();
}
function setShell(shell,persist=true){
 const value=shell==="xp"?"xp":"studio",style=$("xpShellStyles");
 document.body.dataset.shell=value;
 if(style)style.media=value==="xp"?"all":"not all";
 const picker=$("shellPicker");if(picker)picker.value=value;
 return persist?store("tgrmlither-shell",value):true;
}
function bindShellControls(){
 // Migrate existing installs once: XP Luna returns as the default, but later user choices persist.
 const migrated=loadStore("tgrmlither-shell-default-xp-v1",false);
 if(!migrated){
  setShell("xp",true);
  store("tgrmlither-shell-default-xp-v1",true);
 }else{
  setShell(loadStore("tgrmlither-shell","xp"),false);
 }
 const picker=$("shellPicker");if(picker)picker.onchange=()=>{const previous=loadStore("tgrmlither-shell","xp");if(!setShell(picker.value,true)){setShell(previous,false);return}if(!store("tgrmlither-shell-default-xp-v1",true)){setShell(previous,true);return}say(picker.value==="xp"?"Включена оболочка Windows XP Luna":"Включена современная оболочка")};
}
function renumberInspectorSections(){
 const sections=Array.from(document.querySelectorAll("#inspector > .control")).filter(section=>!section.classList.contains("hidden"));
 let index=0;
 for(const section of sections){
  const title=Array.from(section.children).find(child=>child.classList.contains("controltitle"));if(!title)continue;
  const span=Array.from(title.children).find(child=>child.tagName==="SPAN");if(!span)continue;
  if(span.dataset.baseTitle===undefined)span.dataset.baseTitle=span.textContent.trim().replace(/^\d+\s*\/\s*/,"");
  span.textContent=String(++index).padStart(2,"0")+" / "+span.dataset.baseTitle;
 }
}
function initInspectorSections(){
 document.querySelectorAll("#inspector > .control").forEach(section=>{
  if(section.dataset.sectionToggle==="true")return;section.dataset.sectionToggle="true";
  const title=Array.from(section.children).find(child=>child.classList.contains("controltitle"));if(!title)return;
  const labelSpan=Array.from(title.children).find(child=>child.tagName==="SPAN");
  const label=()=>((labelSpan?.textContent||"раздел").trim().replace(/^\d+\s*\/\s*/,""));
  const toggle=document.createElement("button");toggle.type="button";toggle.className="section-toggle";toggle.setAttribute("aria-expanded","true");toggle.title="Свернуть раздел";
  const chevron=document.createElement("span");chevron.className="section-chevron";chevron.setAttribute("aria-hidden","true");chevron.textContent="▾";toggle.append(chevron);
  toggle.setAttribute("aria-label","Свернуть раздел: "+label());
  toggle.addEventListener("click",()=>{
   const collapsed=section.classList.toggle("is-collapsed");
   toggle.setAttribute("aria-expanded",String(!collapsed));toggle.title=collapsed?"Развернуть раздел":"Свернуть раздел";
   toggle.setAttribute("aria-label",(collapsed?"Развернуть раздел: ":"Свернуть раздел: ")+label());
  });
  title.append(toggle);
 });
}
function setInspectorLevel(level,persist=true){
 const value=level==="advanced"?"advanced":"basic";
 document.body.dataset.inspectorLevel=value;
 const button=$("advancedToggle");if(button){button.setAttribute("aria-pressed",String(value==="advanced"));button.textContent=value==="advanced"?"Скрыть доп.":"Дополнительно";button.title=value==="advanced"?"Скрыть расширенные параметры":"Показать расширенные параметры"}
 return persist?store("tgrmlither-inspector-level",value):true;
}
function bindInspectorLevel(){
 setInspectorLevel(loadStore("tgrmlither-inspector-level","basic"),false);
 $("advancedToggle").onclick=()=>{const previous=document.body.dataset.inspectorLevel==="advanced"?"advanced":"basic",next=previous==="advanced"?"basic":"advanced";if(!setInspectorLevel(next,true))setInspectorLevel(previous,false)};
}
function openExportModal(){
 if(!src){say("Сначала загрузите изображение");return}
 $("exportJpegQuality").value=$("jpegQuality").value;$("exportJpegQualityValue").textContent=$("jpegQuality").value+"%";
 updateExportFormatUI();
 
 $("exportModal").classList.remove("hidden");$("exportFormat").focus();
}
function closeExportModal(){$("exportModal").classList.add("hidden")}
function openHelpModal(){const modal=$("helpModal");if(!modal)return;modal.classList.remove("hidden");$("helpClose")?.focus()}
function closeHelpModal(){$("helpModal")?.classList.add("hidden")}
function toggleHelpModal(){const modal=$("helpModal");if(!modal)return;if(modal.classList.contains("hidden"))openHelpModal();else closeHelpModal()}
function stepAlgorithm(delta){
 const select=$("algorithm");if(!select||select.disabled)return;
 const options=Array.from(select.options).filter(option=>!option.disabled);if(options.length<2)return;
 const index=Math.max(0,options.findIndex(option=>option.value===select.value)),next=options[(index+delta+options.length)%options.length];
 select.value=next.value;select.dispatchEvent(new Event("change",{bubbles:true}));
}
async function confirmExport(){
 const format=$("exportFormat").value;closeExportModal();
 if(format!=="project"&&original){original=false;$("toggleOriginal").textContent="◉ Показать оригинал";renderImmediate()}
 if(format!=="project")await waitForProcessingPreview();
 const rasterScale=clamp(Math.round(Number($("exportScale")?.value)||1),1,8);
 if(format==="png")await exportImage("png",{scale:rasterScale});
 else if(format==="jpeg")await exportImage("jpeg",{scale:rasterScale});
 else if(format==="webp")await exportImage("webp",{scale:rasterScale});
 else if(format==="svgColor"){if(exportSvg(false))markResultExported()}
 else if(format==="svgBlack"){if(exportSvg(true))markResultExported()}
 else if(format==="svgCmyk"){if(exportCmykSvg())markResultExported()}
 else if(format==="project")project();
 else if(format==="copy")copyResult();
}

function controls(){$("shuffleUnlockedPalette").onclick=shuffleUnlockedPalette;document.addEventListener("change",event=>{const target=event.target;if(!WORKSPACE_NAMES.includes(mode)||!target.matches("input,select,textarea")||!target.closest("#inspector"))return;saveWorkspaceSettings(mode)});const binds=[["scale","scale"," px"],["markScale","markScale","%"],["blend","blend","%"],["smoothing","smoothing","%"],["levels","levels",""],["threshold","threshold",""],["patternAngle","patternAngle","°"],["depth","depth","%"],["contrast","contrast","%"],["brightness","brightness",""],["midtones","midtones","%"],["highlights","highlights","%"],["shapeRotation","shapeRotation","°"],["blur","blur"," px"],["jitter","jitter","%"],["asciiWidth","asciiWidth",""],["asciiDepth","asciiDepth",""],["asciiCellSize","asciiCellSize"," px"],["asciiOffset","asciiOffset",""],["neoGlowLength","neoGlowLength","%"],["neoGlowBrightness","neoGlowBrightness","%"],["neoGlowVisibility","neoGlowVisibility","%"],["neoGlowPhase","neoGlowPhase","%"]];for(const [id,key,suffix] of binds)$(id).addEventListener("input",()=>{s[key]=Number($(id).value);$(id+"V").textContent=$(id).value+suffix;queueRender()});$("jpegQuality").addEventListener("input",()=>{s.jpegQuality=Number($("jpegQuality").value);$("jpegQualityV").textContent=s.jpegQuality+"%"});$("jpegQuality").onchange=()=>{if(WORKSPACE_NAMES.includes(mode))saveWorkspaceSettings(mode)};$("qualityMode").onchange=()=>{s.qualityMode=$("qualityMode").value;saveWorkspaceSettings(mode);render();say("Точность обработки: "+$("qualityMode").selectedOptions[0].textContent)};$("colorMatch").onchange=()=>{s.colorMatch=$("colorMatch").value==="oklab"?"oklab":"rgb";saveWorkspaceSettings(mode);render();say("Сопоставление цветов: "+(s.colorMatch==="oklab"?"OKLab":"sRGB"))};$("linearDiffusion").onchange=()=>{s.linearDiffusion=$("linearDiffusion").checked;saveWorkspaceSettings(mode);render();say(s.linearDiffusion?"Линейная диффузия включена":"Линейная диффузия выключена")};$("serpentine").onchange=()=>{s.serpentine=$("serpentine").checked;if(WORKSPACE_NAMES.includes(mode))saveWorkspaceSettings(mode);render()};$("serpentineControl").addEventListener("click",event=>{event.preventDefault();s.serpentine=!s.serpentine;$("serpentine").checked=s.serpentine;if(WORKSPACE_NAMES.includes(mode))saveWorkspaceSettings(mode);render()});$("algorithm").onchange=()=>{const next=$("algorithm").value;if(next==="shape"){setMode("shape");return}if(next==="ascii"){setMode("script");return}s.algorithm=next;if(mode==="shape"||mode==="script")setMode("editor");else{sync();render()}};$("invert").onchange=()=>{s.invert=$("invert").checked;render()};$("colorMode").onchange=()=>{s.colorMode=$("colorMode").value;if(s.colorMode==="source"){if(!src){s.colorMode="color";$("colorMode").value="color";say("Сначала откройте изображение для извлечения исходной палитры")}else extractPalette()}render()};$("patternShape").onchange=()=>{s.patternShape=$("patternShape").value;render()};$("shape").onchange=()=>{s.shape=$("shape").value;render()};$("asciiSet").onchange=()=>{s.asciiSet=$("asciiSet").value;updateGlyphPreview();render()};$("asciiCustomChars").addEventListener("input",()=>{s.asciiCustomChars=Array.from($("asciiCustomChars").value).slice(0,10).join("");$("asciiCustomCount").textContent=Array.from(s.asciiCustomChars).length+" / 10";queueRender()});["asciiColorMode","asciiBgMode","neoGlowDirection"].forEach(id=>$(id).onchange=()=>{s[id]=$(id).value;render()});["asciiBgColor","asciiTextColor","neoGlowColor"].forEach(id=>$(id).oninput=()=>{s[id]=$(id).value;queueRender()});$("neoGlowEnabled").onclick=()=>{s.neoGlowEnabled=!s.neoGlowEnabled;const toggle=$("neoGlowEnabled");toggle.setAttribute("aria-checked",String(s.neoGlowEnabled));if(WORKSPACE_NAMES.includes(mode))saveWorkspaceSettings(mode);render();toggle.setAttribute("aria-checked",String(s.neoGlowEnabled))};$("shapeDistribution").onchange=()=>{s.shapeDistribution=$("shapeDistribution").value;render()};for(let i=0;i<4;i++)for(const [cap,key] of [["Shape","shape"],["Size","size"],["Color","color"]]){const el=$("band"+cap+i);el.addEventListener(key==="size"?"input":"change",()=>{s.shapeBands=s.shapeBands||def.shapeBands.map(b=>({...b}));s.shapeBands[i][key]=key==="size"?Number(el.value):el.value;key==="size"?queueRender():render()})}for(let i=0;i<4;i++)$("bandRotation"+i).addEventListener("input",()=>{s.shapeBands=s.shapeBands||def.shapeBands.map(b=>({...b}));s.shapeBands[i].rotation=Number($("bandRotation"+i).value);$("bandRotation"+i+"V").textContent=s.shapeBands[i].rotation+"°";queueRender()});for(let i=0;i<3;i++)$("shapeThreshold"+i).addEventListener("input",()=>{const t=[...(s.shapeThresholds||def.shapeThresholds)],v=Number($("shapeThreshold"+i).value);if(i===0)t[i]=clamp(v,5,t[1]-5);else if(i===1)t[i]=clamp(v,t[0]+5,t[2]-5);else t[i]=clamp(v,t[1]+5,95);s.shapeThresholds=t;sync();queueRender()});for(let i=0;i<4;i++)$("customColor"+(i+1)).oninput=()=>{s.customColors=Array.isArray(s.customColors)?[...s.customColors]:[...def.customColors];while(s.customColors.length<4)s.customColors.push(def.customColors[s.customColors.length]);for(let j=0;j<4;j++)s.customColors[j]=$("customColor"+(j+1)).value;pal.custom.c=s.customColors;store("ditherlab-colors",s.customColors);const pb=document.querySelector('.palette[data-palette="custom"]');if(pb)pb.querySelectorAll(".swatches i").forEach((el,j)=>{if(s.customColors[j])el.style.background=s.customColors[j]});renderActivePaletteEditor();queueRender()};$("useCustomPalette").onclick=()=>{const colors=[1,2,3,4].map(i=>$("customColor"+i).value),nextWorkspaces={...workspaceSettings},entries=[["ditherlab-colors",colors]];if(WORKSPACE_NAMES.includes(mode)){nextWorkspaces[mode]={...s,palette:"custom",customColors:colors};entries.push(["tgrmlithering-workspaces",nextWorkspaces])}if(!storeTransaction(entries))return;s.customColors=[...colors];pal.custom.c=[...colors];s.palette="custom";if(WORKSPACE_NAMES.includes(mode))workspaceSettings=nextWorkspaces;sync();render();say("Собственная палитра включена")};$("extractPalette").onclick=extractPalette;$("exportPalette").onclick=exportPalette;$("importPalette").onclick=()=>$("paletteInput").click();
$("savePaletteToLibrary").onclick=savePaletteToLibrary;
$("applyLibraryPalette").onclick=()=>{const id=$("paletteLibrarySelect").value;if(!pal[id]){say("Выберите палитру");return}const previous=s.palette;s.palette=id;if(WORKSPACE_NAMES.includes(mode)&&!saveWorkspaceSettings(mode)){s.palette=previous;return}sync();renderActivePaletteEditor();render();say("Активна палитра «"+pal[id].name+"»")};
$("deleteLibraryPalette").onclick=deletePaletteFromLibrary;
$("exportPaletteLibrary").onclick=exportPaletteLibrary;
$("importPaletteLibrary").onclick=()=>$("paletteLibraryInput").click();
$("paletteLibraryInput").onchange=async e=>{const f=e.target.files[0];if(f)await importPaletteLibrary(f);e.target.value=""};$("paletteInput").onchange=async e=>{const f=e.target.files[0];if(f)await importPaletteFile(f);e.target.value=""};for(const el of document.querySelectorAll('.effect-control .effect-toggle[role="checkbox"][data-effect]')){
 const toggleEffect=()=>{
  const panelScope=el.closest("[data-effect-scope]")?.dataset.effectScope;
  if(panelScope!==mode||!WORKSPACE_NAMES.includes(panelScope))return;
  const key=el.dataset.effect,checked=el.getAttribute("aria-checked")!=="true",active=new Set(s.effects||[]);
  el.setAttribute("aria-checked",String(checked));
  if(checked)active.add(key);else active.delete(key);
  s.effects=[...active];
  s.effectOrder=s.effectOrder||[];
  for(const k of EFFECT_KEYS)if(!s.effectOrder.includes(k))s.effectOrder.push(k);
  el.closest(".effect-control")?.classList.toggle("is-active",checked);
  saveWorkspaceSettings(panelScope);
  render();
 };
 el.addEventListener("click",toggleEffect);
 el.addEventListener("keydown",e=>{if(e.key===" "||e.key==="Enter"){e.preventDefault();toggleEffect()}});
 const panelScope=el.closest("[data-effect-scope]")?.dataset.effectScope,key=el.dataset.effect;
 const lockButton=document.createElement("button");
 lockButton.type="button";lockButton.className="effect-lock";lockButton.dataset.effectLock=key;
 lockButton.setAttribute("aria-pressed",String(!!effectLocks[panelScope]?.[key]));
 lockButton.innerHTML=effectLockIcon(!!effectLocks[panelScope]?.[key]);
 lockButton.title="Зафиксировать текущее состояние для случайных стилей";
 lockButton.setAttribute("aria-label","Зафиксировать состояние · "+(el.closest(".effect-control")?.querySelector("label")?.textContent.trim()||key));
 lockButton.addEventListener("click",event=>{
  event.preventDefault();event.stopPropagation();
  if(panelScope!==mode||!WORKSPACE_NAMES.includes(panelScope))return;
  const next=normaliseEffectLocks(effectLocks),scopeLocks={...(next[panelScope]||{})};
  if(scopeLocks[key])delete scopeLocks[key];else scopeLocks[key]=true;
  if(Object.keys(scopeLocks).length)next[panelScope]=scopeLocks;else delete next[panelScope];
  if(!store(EFFECT_LOCKS_STORAGE_KEY,next)){say("Не удалось сохранить блокировку эффекта");return}
  effectLocks=next;syncEffectLockButtons();
  say(scopeLocks[key]?"Состояние эффекта зафиксировано":"Блокировка эффекта снята");
 });
 el.insertAdjacentElement("afterend",lockButton);
}
document.querySelectorAll(".effect-control").forEach(row=>{
 const panel=row.closest("[data-effect-scope]"),effect=row.querySelector("[data-effect]");
 if(!panel||!effect)return;
 const panelScope=panel.dataset.effectScope,key=effect.dataset.effect,actions=document.createElement("span");
 actions.className="effect-order-actions";
 for(const [caption,delta] of [["↑",-1],["↓",1]]){
  const b=document.createElement("button");b.type="button";b.textContent=caption;
  b.title=delta<0?"Выше в стеке":"Ниже в стеке";b.setAttribute("aria-label",b.title+" · "+key);
  b.onclick=()=>{
   if(panelScope!==mode||!WORKSPACE_NAMES.includes(panelScope))return;
   const order=s.effectOrder||[],i=order.indexOf(key),j=i+delta;
   if(i<0||j<0||j>=order.length)return;
   [order[i],order[j]]=[order[j],order[i]];s.effectOrder=order;
   saveWorkspaceSettings(panelScope);syncEffectOrderPanel(panelScope);render();say("Порядок эффектов обновлён");
  };
  actions.append(b);
 }
 row.insertBefore(actions,row.querySelector(".effect-intensity"));
});
for(const el of document.querySelectorAll("[data-effect-strength]")){
 el.addEventListener("input",()=>{
  const panelScope=el.closest("[data-effect-scope]")?.dataset.effectScope;
  if(panelScope!==mode||!WORKSPACE_NAMES.includes(panelScope))return;
  const key=el.dataset.effectStrength;
  s.effectStrength=s.effectStrength||{};s.effectStrength[key]=Number(el.value);
  const output=el.closest(".effect-intensity")?.querySelector("output");
  if(output)output.textContent=el.value+"%";
  queueRender();
 });
 el.addEventListener("change",()=>{
  const panelScope=el.closest("[data-effect-scope]")?.dataset.effectScope;
  if(panelScope===mode)saveWorkspaceSettings(panelScope);
 });
}
for(const el of document.querySelectorAll("[data-effect-param]")){
 el.addEventListener("input",()=>{
  const panelScope=el.closest("[data-effect-scope]")?.dataset.effectScope,owner=el.closest("[data-effect-params]")?.dataset.effectParams,param=el.dataset.effectParam;
  if(panelScope!==mode||!WORKSPACE_NAMES.includes(panelScope)||!owner||!param)return;
  s.effectParams=s.effectParams||{};s.effectParams[owner]=s.effectParams[owner]||{};s.effectParams[owner][param]=clamp(Number(el.value)||0,0,100);
  const output=el.closest(".effect-param")?.querySelector("output");if(output)output.textContent=el.value+"%";
  queueRender();
 });
 el.addEventListener("change",()=>{
  const panelScope=el.closest("[data-effect-scope]")?.dataset.effectScope;
  if(panelScope===mode)saveWorkspaceSettings(panelScope);
 });
}
}
function renderAlgorithmStackUI(){
 const box=$("algorithmLayerList");if(!box)return;
 const layers=s.algorithmLayers||[];
 if(!layers.length){box.innerHTML='<div class="stack-empty">Дополнительных слоёв пока нет.</div>';return}
 const opts=Array.from($("layerAlgorithmSelect").options).map(o=>({value:o.value,label:o.textContent}));
 box.innerHTML=layers.map((layer,i)=>{
  const options=opts.map(o=>'<option value="'+o.value+'"'+(o.value===layer.algorithm?' selected':'')+'>'+o.label+'</option>').join("");
  const blends=[["normal","Обычный"],["multiply","Умножение"],["screen","Осветление"],["overlay","Перекрытие"],["darken","Затемнение"],["lighten","Светлее"],["difference","Разница"]].map(([v,n])=>'<option value="'+v+'"'+(v===layer.blend?' selected':'')+'>'+n+'</option>').join("");
  return '<div class="algorithm-layer" data-layer-index="'+i+'"><div class="algorithm-layer-head"><strong>Слой '+(i+1)+' · '+(labels[layer.algorithm]||layer.algorithm)+'</strong><span class="stack-spacer"></span><button type="button" data-layer-action="up" aria-label="Поднять слой '+(i+1)+'" '+(i===0?'disabled':'')+'>↑</button><button type="button" data-layer-action="down" aria-label="Опустить слой '+(i+1)+'" '+(i===layers.length-1?'disabled':'')+'>↓</button></div><select class="select full" data-layer-field="algorithm" aria-label="Алгоритм слоя '+(i+1)+'">'+options+'</select><div class="field"><div class="fieldtop"><label>Непрозрачность</label><output class="val">'+Math.round(layer.opacity)+'%</output></div><input class="stack-opacity" type="range" min="0" max="100" value="'+Math.round(layer.opacity)+'" data-layer-field="opacity" aria-label="Непрозрачность слоя '+(i+1)+'"></div><div class="field"><div class="fieldtop"><label>Режим смешивания</label></div><select class="select full" data-layer-field="blend" aria-label="Режим смешивания слоя '+(i+1)+'">'+blends+'</select></div><div class="stack-layer-bottom"><span style="font-size:9px;color:var(--muted)">Алгоритм поверх базового</span><button type="button" class="algorithm-layer-remove" data-layer-action="remove">Удалить</button></div></div>';
 }).join("");
}
function initAlgorithmStack(){
 const picker=$("layerAlgorithmSelect"),algorithm=$("algorithm");picker.innerHTML="";
 Array.from(algorithm.options).forEach(o=>{if(!o.value||o.value==="ascii")return;const opt=document.createElement("option");opt.value=o.value;opt.textContent=labels[o.value]||o.textContent;picker.append(opt)});
 $("addAlgorithmLayer").onclick=()=>{
  if((s.algorithmLayers||[]).length>=4){say("Максимум 4 дополнительных слоя");return}
  s.algorithmLayers=s.algorithmLayers||[];s.algorithmLayers.push({algorithm:picker.value||"bayer4",opacity:55,blend:"normal",enabled:true});
  saveWorkspaceSettings(mode);renderAlgorithmStackUI();render();say("Алгоритмический слой добавлен");
 };
 const box=$("algorithmLayerList");
 box.addEventListener("change",e=>{
  const field=e.target.dataset.layerField;if(!field)return;const wrap=e.target.closest("[data-layer-index]"),i=Number(wrap?.dataset.layerIndex),layer=(s.algorithmLayers||[])[i];if(!layer)return;
  if(field==="algorithm"&&LAYER_ALGORITHMS.has(e.target.value))layer.algorithm=e.target.value;
  if(field==="blend"&&LAYER_BLEND_MODES.includes(e.target.value))layer.blend=e.target.value;
  if(field==="opacity")layer.opacity=clamp(Number(e.target.value),0,100);
  saveWorkspaceSettings(mode);renderAlgorithmStackUI();render();say("Стек алгоритмов обновлён");
 });
 box.addEventListener("input",e=>{
  if(e.target.dataset.layerField!=="opacity")return;const wrap=e.target.closest("[data-layer-index]"),layer=(s.algorithmLayers||[])[Number(wrap?.dataset.layerIndex)];if(!layer)return;
  layer.opacity=clamp(Number(e.target.value),0,100);const output=wrap.querySelector("output");if(output)output.textContent=Math.round(layer.opacity)+"%";queueRender();
 });
 box.addEventListener("click",e=>{
  const b=e.target.closest("[data-layer-action]");if(!b)return;const wrap=b.closest("[data-layer-index]"),i=Number(wrap?.dataset.layerIndex),layers=s.algorithmLayers||[];if(!layers[i])return;
  const action=b.dataset.layerAction;if(action==="remove")layers.splice(i,1);
  else{const j=i+(action==="up"?-1:1);if(j<0||j>=layers.length)return;[layers[i],layers[j]]=[layers[j],layers[i]]}
  s.algorithmLayers=layers;saveWorkspaceSettings(mode);renderAlgorithmStackUI();render();say("Стек алгоритмов обновлён");
 });
}
function syncEffectOrderPanel(scope){
 const panel=$(scope==="editor"?"generalEffectsControl":scope+"EffectsControl"),list=panel?.querySelector(".effects");
 if(!list)return;
 const profile=scope===mode?s:(workspaceSettings[scope]||def);
 const order=Array.isArray(profile.effectOrder)?profile.effectOrder:def.effectOrder;
 const rows=Array.from(list.querySelectorAll(".effect-control"));
 const rank=new Map(order.map((key,index)=>[key,index]));
 rows.sort((a,b)=>{
  const ka=a.querySelector("[data-effect]")?.dataset.effect,kb=b.querySelector("[data-effect]")?.dataset.effect;
  return (rank.get(ka)??Number.MAX_SAFE_INTEGER)-(rank.get(kb)??Number.MAX_SAFE_INTEGER);
 });
 rows.forEach(row=>list.appendChild(row));
 rows.forEach((row,index)=>{
  const key=row.querySelector("[data-effect]")?.dataset.effect,label=row.querySelector("label")?.textContent.trim()||key||"эффект";
  const buttons=row.querySelectorAll(".effect-order-actions button");
  buttons.forEach((button,buttonIndex)=>{
   const up=buttonIndex===0;
   button.disabled=up?index===0:index===rows.length-1;
   button.title=up?"Выше в стеке":"Ниже в стеке";
   button.setAttribute("aria-label",(up?"Поднять":"Опустить")+" · "+label);
  });
 });
}
function syncEffectOrderPanels(){for(const scope of WORKSPACE_NAMES)syncEffectOrderPanel(scope)}
function sync(){$("serpentine").checked=!!s.serpentine;$("invert").checked=!!s.invert;$("linearDiffusion").checked=!!s.linearDiffusion;$("colorMatch").value=s.colorMatch==="oklab"?"oklab":"rgb";for(const k of ["algorithm","scale","markScale","blend","smoothing","qualityMode","jpegQuality","levels","threshold","patternAngle","patternShape","depth","contrast","brightness","midtones","highlights","blur","colorMode","shape","jitter","shapeDistribution","shapeRotation","asciiWidth","asciiSet","asciiDepth","asciiCellSize","asciiOffset","asciiCustomChars","asciiColorMode","asciiBgMode","asciiBgColor","asciiTextColor","neoGlowDirection","neoGlowLength","neoGlowBrightness","neoGlowVisibility","neoGlowPhase","neoGlowColor"])if($(k))$(k).value=s[k]??def[k];if(["shape","ascii"].includes(s.algorithm))$("algorithm").value="bayer4";$("scaleV").textContent=s.scale+" px";$("markScaleV").textContent=(s.markScale??100)+"%";$("blendV").textContent=(s.blend??100)+"%";$("smoothingV").textContent=(s.smoothing??0)+"%";$("jpegQualityV").textContent=(s.jpegQuality??94)+"%";$("levelsV").textContent=s.levels;if($("paletteExtractCount"))$("paletteExtractCount").value=String(clamp(Number(s.levels)||6,2,16));$("thresholdV").textContent=s.threshold;$("patternAngleV").textContent=(s.patternAngle??45)+"°";$("vectorThresholdV").textContent=$("vectorThreshold")?.value??145;if($("cmykCellV"))$("cmykCellV").textContent=($("cmykCell")?.value??8)+" px";$("depthV").textContent=(s.depth??70)+"%";$("contrastV").textContent=s.contrast+"%";$("brightnessV").textContent=s.brightness;$("midtonesV").textContent=s.midtones+"%";$("highlightsV").textContent=s.highlights+"%";$("shapeRotationV").textContent=s.shapeRotation+"°";$("blurV").textContent=s.blur+" px";$("jitterV").textContent=s.jitter+"%";$("asciiWidthV").textContent=s.asciiWidth;$("asciiDepthV").textContent=s.asciiDepth;$("asciiCellSizeV").textContent=s.asciiCellSize+" px";$("asciiOffsetV").textContent=s.asciiOffset;$("asciiCustomCount").textContent=Array.from(s.asciiCustomChars||"").length+" / 10";$("neoGlowLengthV").textContent=s.neoGlowLength+"%";$("neoGlowBrightnessV").textContent=s.neoGlowBrightness+"%";$("neoGlowVisibilityV").textContent=s.neoGlowVisibility+"%";$("neoGlowPhaseV").textContent=Math.round(s.neoGlowPhase)+"%";$("neoGlowEnabled").setAttribute("aria-checked",String(!!s.neoGlowEnabled));const activeScope=effectScopeForMode();
document.querySelectorAll('.effect-control .effect-toggle[role="checkbox"][data-effect]').forEach(e=>{
 const scope=e.closest("[data-effect-scope]")?.dataset.effectScope;
 if(!WORKSPACE_NAMES.includes(scope))return;
 const profile=scope===activeScope?s:(workspaceSettings[scope]||def);
 const checked=(profile.effects||[]).includes(e.dataset.effect);
 e.setAttribute("aria-checked",String(checked));e.closest(".effect-control")?.classList.toggle("is-active",checked);
});
syncEffectLockButtons();
document.querySelectorAll("[data-effect-strength]").forEach(e=>{
 const scope=e.closest("[data-effect-scope]")?.dataset.effectScope;
 if(!WORKSPACE_NAMES.includes(scope))return;
 const profile=scope===activeScope?s:(workspaceSettings[scope]||def);
 const key=e.dataset.effectStrength;e.value=(profile.effectStrength||{})[key]??50;
 const output=e.closest(".effect-intensity")?.querySelector("output");if(output)output.textContent=e.value+"%";
});
document.querySelectorAll("[data-effect-param]").forEach(e=>{
 const scope=e.closest("[data-effect-scope]")?.dataset.effectScope,owner=e.closest("[data-effect-params]")?.dataset.effectParams,param=e.dataset.effectParam;
 if(!WORKSPACE_NAMES.includes(scope)||!owner||!param||!EFFECT_PARAM_DEFS[owner])return;
 const profile=scope===activeScope?s:(workspaceSettings[scope]||def);
 const value=(profile.effectParams||{})[owner]?.[param]??def.effectParams[owner][param];e.value=value;
 const output=e.closest(".effect-param")?.querySelector("output");if(output)output.textContent=e.value+"%";
});
document.querySelectorAll(".palette").forEach(e=>{const active=e.dataset.palette===s.palette;e.classList.toggle("active",active);e.setAttribute("aria-pressed",String(active))});(s.customColors||pal.custom.c).forEach((c,i)=>{const el=$("customColor"+(i+1));if(el)el.value=c});pal.custom.c=s.customColors||pal.custom.c;for(let i=0;i<4;i++)if($("bandShape"+i)){const b=(s.shapeBands||def.shapeBands)[i];$("bandShape"+i).value=b.shape;$("bandSize"+i).value=b.size;$("bandColor"+i).value=b.color;$("bandRotation"+i).value=b.rotation??0;$("bandRotation"+i+"V").textContent=(b.rotation??0)+"°"}const ts=s.shapeThresholds||def.shapeThresholds;for(let i=0;i<3;i++){$("shapeThreshold"+i).value=ts[i];$("shapeThreshold"+i+"V").textContent=ts[i]+"%"}renderAlgorithmStackUI();syncEffectOrderPanels();updateAlgorithmHint()}
let paletteScrollPreview=null,paletteScrollBase=null;
function initPalettes(){const paletteContainer=$("palettes");if(paletteContainer.dataset.wheelPreview!=="enabled"){paletteContainer.dataset.wheelPreview="enabled";paletteContainer.addEventListener("wheel",event=>{if(!event.deltaY&&!event.deltaX)return;event.preventDefault();const keys=Object.keys(pal);if(!paletteScrollPreview)paletteScrollBase=s.palette;const current=paletteScrollPreview||s.palette,index=Math.max(0,keys.indexOf(current)),direction=(event.deltaY||event.deltaX)>0?1:-1;paletteScrollPreview=keys[(index+direction+keys.length)%keys.length];s.palette=paletteScrollPreview;sync();renderActivePaletteEditor();render()},{passive:false});paletteContainer.addEventListener("pointerleave",()=>{if(!paletteScrollPreview)return;const prior=paletteScrollBase||"moss";paletteScrollPreview=null;paletteScrollBase=null;if(s.palette!==prior){s.palette=prior;sync();renderActivePaletteEditor();render()}})}paletteContainer.innerHTML="";for(const [key,p] of Object.entries(pal)){let b=document.createElement("button");b.className="palette";b.dataset.palette=key;b.title=p.name;let sw=document.createElement("span");sw.className="swatches";p.c.forEach(c=>{let i=document.createElement("i");i.style.background=c;sw.append(i)});let nm=document.createElement("span");nm.className="pname";nm.textContent=p.name;b.append(sw,nm);b.onclick=()=>{paletteScrollPreview=null;paletteScrollBase=null;s.palette=key;sync();renderActivePaletteEditor();render();if(WORKSPACE_NAMES.includes(mode))saveWorkspaceSettings(mode)};paletteContainer.append(b)}renderActivePaletteEditor()}
function extractPalette(){
 if(!src){say("Сначала откройте изображение");return}
 const sample=document.createElement("canvas"),sampleSize=96;sample.width=sampleSize;sample.height=sampleSize;
 const pixels=[];
 try{
  const context=sample.getContext("2d",{willReadFrequently:true});
  if(!context)throw new Error("Canvas 2D context unavailable");
  context.drawImage(src,0,0,sampleSize,sampleSize);
  const data=context.getImageData(0,0,sampleSize,sampleSize).data;
  for(let i=0;i<data.length;i+=4)if(data[i+3]>16)pixels.push([data[i],data[i+1],data[i+2]]);
 }catch(error){say("Не удалось извлечь цвета из изображения");return}
 finally{releaseCanvasBuffer(sample)}
 if(!pixels.length){say("В изображении нет доступных цветов");return}
 const count=clamp(Number(s.levels)||Number($("paletteExtractCount")?.value)||6,2,16);
 const extractMode=["balanced","vibrant","tonal"].includes($("paletteExtractMode")?.value)?$("paletteExtractMode").value:"balanced";
 const weights=pixels.map(([r,g,b])=>{
  if(extractMode==="vibrant"){const chroma=(Math.max(r,g,b)-Math.min(r,g,b))/255;return .12+chroma*chroma*3.4}
  if(extractMode==="tonal"){const l=(r*.2126+g*.7152+b*.0722)/255;return 1.15-Math.abs(l-.5)*1.55}
  return 1;
 });
 const order=pixels.map((_,index)=>index).sort((a,b)=>lumin(...pixels[a])-lumin(...pixels[b]));
 const totalWeight=weights.reduce((sum,value)=>sum+value,0)||1;
 const pickQuantile=fraction=>{let running=0;for(const index of order){running+=weights[index];if(running>=totalWeight*fraction)return [...pixels[index]]}return [...pixels[order[order.length-1]]]};
 // Deterministic weighted quantiles seed the centroids; weighted k-means then refines them.
 let centers=Array.from({length:Math.min(count,pixels.length)},(_,k)=>pickQuantile((k+.5)/Math.min(count,pixels.length)));
 if(centers.length<2){centers=[[0,0,0],[255,255,255]]}
 for(let pass=0;pass<12;pass++){
  const sums=centers.map(()=>[0,0,0,0]);
  for(let index=0;index<pixels.length;index++){
   const value=pixels[index],weight=weights[index];
   let win=0,dist=Infinity;
   for(let c=0;c<centers.length;c++){
    const center=centers[c],distance=(value[0]-center[0])**2+(value[1]-center[1])**2+(value[2]-center[2])**2;
    if(distance<dist){dist=distance;win=c}
   }
   const total=sums[win];total[0]+=value[0]*weight;total[1]+=value[1]*weight;total[2]+=value[2]*weight;total[3]+=weight;
  }
  let moved=0;
  centers=centers.map((center,index)=>{
   const total=sums[index];if(!total[3])return center;
   const next=[total[0]/total[3],total[1]/total[3],total[2]/total[3]];moved+=Math.abs(next[0]-center[0])+Math.abs(next[1]-center[1])+Math.abs(next[2]-center[2]);return next;
  });
  if(moved<.6)break;
 }
 // Remove near-duplicate centroids while preserving the requested palette length where colours allow.
 let unique=[];
 for(const center of centers){if(!unique.some(existing=>Math.abs(existing[0]-center[0])+Math.abs(existing[1]-center[1])+Math.abs(existing[2]-center[2])<7))unique.push(center)}
 if(unique.length<2)unique=centers.slice(0,2);
 const extracted=unique.sort((a,b)=>lumin(...a)-lumin(...b)).map(value=>"#"+value.map(channel=>Math.round(clamp(channel,0,255)).toString(16).padStart(2,"0")).join(""));
 const nextWorkspaces={...workspaceSettings},entries=[["ditherlab-colors",extracted]];
 if(WORKSPACE_NAMES.includes(mode)){nextWorkspaces[mode]={...s,levels:extracted.length,palette:"custom",customColors:extracted};entries.push(["tgrmlithering-workspaces",nextWorkspaces])}
 if(!storeTransaction(entries))return;
 s.customColors=[...extracted];pal.custom.c=[...extracted];s.palette="custom";s.levels=extracted.length;
 if(WORKSPACE_NAMES.includes(mode))workspaceSettings=nextWorkspaces;
 initPalettes();renderActivePaletteEditor();sync();render();
 const modeLabel={balanced:"баланс",vibrant:"яркие",tonal:"полутона"}[extractMode];
 say("Color Cat: извлечено цветов: "+extracted.length+" · "+modeLabel);
}
function exportPalette(){const active=pal[s.palette]||pal.custom;download(new Blob([JSON.stringify({format:"tgrmlither-palette",version:1,name:active.name||"My Colors",colors:active.c.map(v=>typeof v==="string"?v:"#"+v.map(n=>Math.round(n).toString(16).padStart(2,"0")).join(""))},null,2)],{type:"application/json"}),"TGRMLither-palette.json")}

function persistActivePaletteColors(key,values){
 const safe=values.map(v=>String(v).toLowerCase()).filter(v=>/^#[0-9a-f]{6}$/i.test(v)).slice(0,16);
 if(safe.length<2||safe.length!==values.length)return false;
 const palette=pal[key];if(!palette)return false;
 const oldPalette=[...palette.c],oldCustom=[...(s.customColors||[])];
 let persisted=false;
 if(key==="custom"){
  s.customColors=[...safe];persisted=store("ditherlab-colors",s.customColors);
 }else{
  const entry=paletteLibrary.find(p=>p.id===key);
  if(entry){
   const oldColors=[...entry.colors];entry.colors=[...safe];
   persisted=store("tgrmlither-palette-library",paletteLibrary);
   if(!persisted)entry.colors=oldColors;
  }else if(Object.prototype.hasOwnProperty.call(pal,key)){
   const overrides=loadStore("tgrmlither-built-in-palette-overrides",{});
   const next={...(overrides&&typeof overrides==="object"?overrides:{})};next[key]=[...safe];
   persisted=store("tgrmlither-built-in-palette-overrides",next);
  }
 }
 if(!persisted){palette.c=oldPalette;s.customColors=oldCustom;return false}
 palette.c=[...safe];
 if(WORKSPACE_NAMES.includes(mode))saveWorkspaceSettings(mode);
 return true;
}
function renderActivePaletteEditor(){
 const box=$("activePaletteEditor"),meta=$("activePaletteMeta"),add=$("addPaletteColor");if(!box)return;
 const key=pal[s.palette]?s.palette:"moss",palette=pal[key]||pal.moss,values=palette.c.map(v=>typeof v==="string"?v:"#"+v.map(n=>Math.round(n).toString(16).padStart(2,"0")).join(""));
 box.innerHTML="";
 if(meta)meta.textContent=values.length+" / 16 цветов";
 if(add)add.disabled=values.length>=16;
 values.forEach((color,index)=>{
  const row=document.createElement("div");row.className="active-palette-row";
  const label=document.createElement("span");label.textContent=String(index+1).padStart(2,"0");
  const input=document.createElement("input");input.type="color";input.value=color;input.dataset.paletteColor=String(index);input.setAttribute("aria-label","Цвет палитры "+(index+1));
  const code=document.createElement("code");code.textContent=color;
  const remove=document.createElement("button");remove.type="button";remove.className="btn sm";remove.textContent="×";remove.title="Удалить цвет "+(index+1);remove.setAttribute("aria-label",remove.title);remove.disabled=values.length<=2;
  input.addEventListener("input",()=>{
   const latest=(pal[key]?.c||values).map(v=>typeof v==="string"?v:"#"+v.map(n=>Math.round(n).toString(16).padStart(2,"0")).join(""));
   latest[index]=input.value.toLowerCase();
   if(!persistActivePaletteColors(key,latest)){say("Палитра должна содержать 2–16 корректных цветов");return}
   code.textContent=input.value.toLowerCase();const swatch=Array.from(document.querySelectorAll(".palette")).find(el=>el.dataset.palette===key)?.querySelectorAll(".swatches i")[index];if(swatch)swatch.style.background=input.value;renderPaletteLibrary();render();
  });
  remove.addEventListener("click",()=>{
   const latest=(pal[key]?.c||values).map(v=>typeof v==="string"?v:"#"+v.map(n=>Math.round(n).toString(16).padStart(2,"0")).join(""));
   if(latest.length<=2){say("В палитре должно остаться хотя бы два цвета");return}
   latest.splice(index,1);persistActivePaletteColors(key,latest);initPalettes();renderPaletteLibrary();renderActivePaletteEditor();sync();render();say("Цвет удалён из палитры");
  });
  const lock=document.createElement("button");lock.type="button";lock.className="btn sm active-palette-lock";const locked=Array.isArray(paletteLocks[key])&&paletteLocks[key][index]===true;lock.setAttribute("aria-pressed",String(locked));lock.textContent=locked?"🔒":"○";lock.title=locked?"Разблокировать цвет":"Заблокировать цвет";lock.setAttribute("aria-label",lock.title+" "+(index+1));lock.addEventListener("click",()=>{const next={...(paletteLocks&&typeof paletteLocks==="object"?paletteLocks:{})},flags=Array.isArray(next[key])?[...next[key]]:[];flags[index]=!flags[index];next[key]=flags;if(!store(PALETTE_LOCKS_KEY,next))return;paletteLocks=next;renderActivePaletteEditor()});row.append(label,input,code,remove,lock);box.append(row);
 });
}
function bindPaletteEditorControls(){
 const add=$("addPaletteColor");if(!add)return;
 add.onclick=()=>{
  const key=pal[s.palette]?s.palette:"moss",current=(pal[key]?.c||pal.moss.c).map(v=>typeof v==="string"?v:"#"+v.map(n=>Math.round(n).toString(16).padStart(2,"0")).join(""));
  if(current.length>=16){say("Максимум 16 цветов в палитре");return}
  const a=hex(current[Math.max(0,Math.floor((current.length-1)/2))]),b=hex(current[Math.min(current.length-1,Math.ceil((current.length-1)/2))]);
  const nextColor="#"+a.map((v,i)=>Math.round((v+b[i])/2).toString(16).padStart(2,"0")).join("");
  current.push(nextColor);if(!persistActivePaletteColors(key,current)){say("Не удалось добавить цвет");return}
  initPalettes();renderPaletteLibrary();renderActivePaletteEditor();sync();render();say("Добавлен новый цвет");
 };
}

function renderPaletteLibrary(){
 const select=$("paletteLibrarySelect"),count=$("paletteLibraryCount");if(!select)return;
 const previous=select.value;select.innerHTML="";
 if(!paletteLibrary.length){const o=document.createElement("option");o.value="";o.textContent="Пока нет сохранённых палитр";select.append(o);$("applyLibraryPalette").disabled=true;$("deleteLibraryPalette").disabled=true}
 else{paletteLibrary.forEach(entry=>{const o=document.createElement("option");o.value=entry.id;o.textContent=entry.name;select.append(o)});select.value=paletteLibrary.some(p=>p.id===s.palette)?s.palette:(paletteLibrary.some(p=>p.id===previous)?previous:paletteLibrary[paletteLibrary.length-1].id);$("applyLibraryPalette").disabled=false;$("deleteLibraryPalette").disabled=false}
 count.textContent=paletteLibrary.length+" / 100 сохранено";
}
function persistPaletteLibrary(){store("tgrmlither-palette-library",paletteLibrary);initPalettes();renderPaletteLibrary();sync();render()}
function savePaletteToLibrary(){
 if(paletteLibrary.length>=100){say("Библиотека заполнена (100 палитр)");return}
 const active=pal[s.palette]||pal.moss,rawName=$("paletteLibraryName").value.trim(),name=(rawName||active.name||("Моя палитра "+(paletteLibrary.length+1))).slice(0,48);
 const colors=active.c.map(v=>typeof v==="string"?v:"#"+v.map(n=>Math.round(n).toString(16).padStart(2,"0")).join(""));
 if(colors.length<2||colors.length>16||!colors.every(c=>/^#[0-9a-f]{6}$/i.test(c))){say("В палитре должно быть от 2 до 16 цветов");return}
 const id="lib_"+Date.now().toString(36),entry={id,name,colors:colors.map(c=>c.toLowerCase())},next=[...paletteLibrary,entry];
 const nextWorkspaces={...workspaceSettings};
 if(WORKSPACE_NAMES.includes(mode))nextWorkspaces[mode]={...s,palette:id};
 const entries=[["tgrmlither-palette-library",next]];
 if(WORKSPACE_NAMES.includes(mode))entries.push(["tgrmlithering-workspaces",nextWorkspaces]);
 if(!storeTransaction(entries))return;
 paletteLibrary.push(entry);pal[id]={name,c:[...entry.colors]};s.palette=id;
 if(WORKSPACE_NAMES.includes(mode))workspaceSettings=nextWorkspaces;
 $("paletteLibraryName").value="";initPalettes();renderPaletteLibrary();sync();render();say("Палитра «"+name+"» сохранена");
}
function deletePaletteFromLibrary(){
 const id=$("paletteLibrarySelect").value,index=paletteLibrary.findIndex(p=>p.id===id);if(index<0){say("Выберите палитру");return}
 const name=paletteLibrary[index].name,nextLibrary=paletteLibrary.filter(p=>p.id!==id),nextWorkspaces={...workspaceSettings};
 for(const workspace of WORKSPACE_NAMES)if(nextWorkspaces[workspace]?.palette===id)nextWorkspaces[workspace]={...nextWorkspaces[workspace],palette:"moss"};
 if(WORKSPACE_NAMES.includes(mode)&&s.palette===id)nextWorkspaces[mode]={...s,palette:"moss"};
 if(!storeTransaction([["tgrmlithering-workspaces",nextWorkspaces],["tgrmlither-palette-library",nextLibrary]]))return;
 paletteLibrary.splice(0,paletteLibrary.length,...nextLibrary);delete pal[id];workspaceSettings=nextWorkspaces;
 if(WORKSPACE_NAMES.includes(mode))s=cloneSettings(workspaceSettings[mode]);
 initPalettes();renderPaletteLibrary();renderActivePaletteEditor();sync();render();say("Палитра удалена: "+name);
}
function exportPaletteLibrary(){download(new Blob([JSON.stringify({format:"tgrmlither-palette-library",version:1,palettes:paletteLibrary.map(p=>({name:p.name,colors:[...p.colors]}))},null,2)],{type:"application/json"}),"TGRMLither-palette-library.json")}
async function importPaletteLibrary(file){
 if(!file)return;
 try{
  const doc=JSON.parse(await readLimitedText(file,MAX_IMPORT_JSON_BYTES,"Файл библиотеки палитр слишком большой"));
  const raw=Array.isArray(doc)?doc:(Array.isArray(doc.palettes)?doc.palettes:Array.isArray(doc.library)?doc.library:doc.colors||doc.palette?[{name:doc.name||"Импортированная палитра",colors:doc.colors||doc.palette}]:[]);
  if(!raw.length)throw Error("empty");
  const nextLibrary=paletteLibrary.slice(),additions=[];let lastId="",serial=0;
  for(const item of raw.slice(0,500)){
   if(!item||(!Array.isArray(item)&&typeof item!=="object"))continue;
   const rawValues=Array.isArray(item)?item:(item.colors||item.c||item.palette||[]),values=(Array.isArray(rawValues)?rawValues:[]).map(v=>typeof v==="string"?v:(v?.hex||v?.color||"")).filter(v=>/^#[0-9a-f]{6}$/i.test(v));
   if(values.length<2||nextLibrary.length>=100)continue;
   const colors=(values.length<=16?values:Array.from({length:16},(_,i)=>values[Math.round(i*(values.length-1)/15)])).map(v=>v.toLowerCase());
   const name=(typeof item.name==="string"?item.name:"Импортированная палитра "+(nextLibrary.length+1)).trim().slice(0,48)||"Импортированная палитра";
   let id;do{id="lib_"+Date.now().toString(36)+"_"+(++serial).toString(36)}while(nextLibrary.some(entry=>entry.id===id));
   const entry={id,name,colors};nextLibrary.push(entry);additions.push(entry);lastId=id;
  }
  if(!additions.length)throw Error("invalid");
  const nextWorkspaces={...workspaceSettings};
  if(WORKSPACE_NAMES.includes(mode))nextWorkspaces[mode]={...s,palette:lastId};
  const entries=[["tgrmlither-palette-library",nextLibrary]];
  if(WORKSPACE_NAMES.includes(mode))entries.push(["tgrmlithering-workspaces",nextWorkspaces]);
  if(!storeTransaction(entries))throw Error("storage");
  paletteLibrary.splice(0,paletteLibrary.length,...nextLibrary);
  for(const entry of additions)pal[entry.id]={name:entry.name,c:[...entry.colors]};
  s.palette=lastId;if(WORKSPACE_NAMES.includes(mode))workspaceSettings=nextWorkspaces;
  sync();initPalettes();renderPaletteLibrary();render();say("Импортировано палитр: "+additions.length);
 }catch(err){say(err?.message==="storage"?"Не удалось сохранить импортированные палитры":"Файл библиотеки палитр не распознан")}
}
async function importPaletteFile(file){
 if(!file)return;
 try{
  const doc=JSON.parse(await readLimitedText(file,MAX_IMPORT_JSON_BYTES,"Файл палитры слишком большой"));
  const raw=Array.isArray(doc)?doc:(doc.colors||doc.palette||doc.stops||[]),colors=raw.map(v=>typeof v==="string"?v:(v?.hex||v?.color||v?.value||"")).filter(v=>/^#[0-9a-f]{6}$/i.test(v)).map(v=>v.toLowerCase());
  if(colors.length<2)throw Error("palette");
  const nextLibrary=paletteLibrary.slice();let selectedPalette,nextCustomColors;
  if(colors.length!==4){
   if(nextLibrary.length>=100)throw Error("palette library full");
   const values=colors.length<=16?colors:Array.from({length:16},(_,i)=>colors[Math.round(i*(colors.length-1)/15)]);
   const id="lib_"+Date.now().toString(36)+"_"+(nextLibrary.length+1).toString(36),name=(typeof doc.name==="string"?doc.name:file.name.replace(/\.json$/i,"")).slice(0,48)||"Imported palette";
   nextLibrary.push({id,name,colors:values});selectedPalette=id;
   nextCustomColors=[0,1,2,3].map(i=>colors[Math.round(i*(colors.length-1)/3)]);
  }else{selectedPalette="custom";nextCustomColors=colors}
  const nextWorkspaces={...workspaceSettings};
  if(WORKSPACE_NAMES.includes(mode))nextWorkspaces[mode]={...s,palette:selectedPalette,customColors:nextCustomColors};
  const entries=[];
  if(nextLibrary.length!==paletteLibrary.length)entries.push(["tgrmlither-palette-library",nextLibrary]);
  entries.push(["ditherlab-colors",nextCustomColors]);
  if(WORKSPACE_NAMES.includes(mode))entries.push(["tgrmlithering-workspaces",nextWorkspaces]);
  if(!storeTransaction(entries))throw Error("storage");
  if(nextLibrary.length!==paletteLibrary.length){
   paletteLibrary.splice(0,paletteLibrary.length,...nextLibrary);
   const added=nextLibrary[nextLibrary.length-1];pal[added.id]={name:added.name,c:[...added.colors]};
  }
  s.palette=selectedPalette;s.customColors=[...nextCustomColors];pal.custom.c=[...nextCustomColors];
  if(WORKSPACE_NAMES.includes(mode))workspaceSettings=nextWorkspaces;
  initPalettes();renderPaletteLibrary();sync();render();
  say(selectedPalette==="custom"?"Палитра импортирована":"Импортирована палитра: "+nextLibrary[nextLibrary.length-1].colors.length+" цветов");
 }catch(err){say(err?.message==="storage"?"Не удалось сохранить импортированную палитру":"Файл палитры слишком большой, библиотека заполнена или файл не распознан")}
}
function slug(t){return(t||"TGRMLither").replace(/[^a-z0-9а-яё_-]+/gi,"-").replace(/^-+|-+$/g,"").slice(0,60)||"TGRMLither"}
const transientDownloadUrls=new Map();
function releaseTransientDownloadUrls(){
 for(const [url,timer] of transientDownloadUrls){clearTimeout(timer);URL.revokeObjectURL(url)}
 transientDownloadUrls.clear();resourceMetrics.transientDownloadUrls=0;
}
function download(blob,name){
 quickStartComplete("export");
 const url=URL.createObjectURL(blob),a=document.createElement("a");
 a.href=url;a.download=name;document.body.append(a);a.click();a.remove();
 const timer=setTimeout(()=>{URL.revokeObjectURL(url);transientDownloadUrls.delete(url);resourceMetrics.transientDownloadUrls=transientDownloadUrls.size},15000);
 transientDownloadUrls.set(url,timer);resourceMetrics.transientDownloadUrls=transientDownloadUrls.size;
}
async function exportImage(type="png",{scale=1}={}){
 if(!src){say("Сначала загрузите изображение");return false}
 if(original){original=false;$("toggleOriginal").textContent="◉ Показать оригинал";renderImmediate()}
 await waitForProcessingPreview();
 const multiplier=clamp(Math.round(Number(scale)||1),1,8),width=Math.max(1,Math.round(out.width*multiplier)),height=Math.max(1,Math.round(out.height*multiplier));
 if(width*height>MAX_SOURCE_PIXELS){say("Экспорт "+width+" × "+height+" px превышает лимит 24 Мп. Выберите меньший масштаб.");return false}
 let source=out,scaled=null;
 if(multiplier>1){scaled=document.createElement("canvas");scaled.width=width;scaled.height=height;const context=scaled.getContext("2d");if(!context){say("Не удалось создать холст для масштабирования экспорта");return false}context.imageSmoothingEnabled=false;context.drawImage(out,0,0,width,height);source=scaled}
 const mime=type==="jpeg"?"image/jpeg":type==="webp"?"image/webp":"image/png",quality=type==="png"?undefined:clamp(Number($("jpegQuality")?.value??s.jpegQuality??94)/100,.7,1);
 return await new Promise(resolve=>{
  try{
   source.toBlob(blob=>{
    if(scaled)releaseCanvasBuffer(scaled);
    if(!blob){say("Экспорт не удался");resolve(false);return}
    const extension=type==="jpeg"?"jpg":type==="webp"?"webp":"png";
    download(blob,slug(srcName)+"-TGRMLither"+(multiplier>1?"-"+multiplier+"x":"")+"."+extension);
    markResultExported();say((type==="jpeg"?"JPEG":type==="webp"?"WebP":"PNG")+" экспортирован"+(multiplier>1?" · "+width+" × "+height+" px":""));resolve(true);
   },mime,quality);
  }catch(error){if(scaled)releaseCanvasBuffer(scaled);say("Экспорт не удался");resolve(false)}
 });
}
function project(){if(animationExporting||animationPlaying){say("Сначала остановите анимацию или завершите экспорт");return}if(!src){say("Сначала загрузите изображение");return}try{if(WORKSPACE_NAMES.includes(mode))saveWorkspaceSettings(mode);const source=src.toDataURL("image/png");if(source.length>MAX_PROJECT_FILE_BYTES){say("Проект слишком велик для сохранения. Уменьшите изображение и повторите экспорт.");return}const projectSettings=cloneSettings(animationScrubPreviewed&&animationScrubBase?animationScrubBase:s);const p={format:"tgrmlither-project",version:PROJECT_SCHEMA_VERSION,schemaVersion:PROJECT_SCHEMA_VERSION,app:"TGRMLither",appVersion:APP_VERSION,workspace:WORKSPACE_NAMES.includes(mode)?mode:"editor",sourceName:srcName,source,settings:projectSettings,workspaces:workspaceSettings,animation:animationClip},json=JSON.stringify(p);if(json.length>MAX_PROJECT_FILE_BYTES){say("Файл проекта превышает лимит 160 МБ. Уменьшите изображение и повторите экспорт.");return}download(new Blob([json],{type:"application/json"}),slug(srcName)+".tgrmlither.json");say("Проект сохранён")}catch(error){say("Не удалось сохранить проект. Попробуйте уменьшить изображение и повторить экспорт.")}}
async function saveStandalone(){
 try{
  let html=standaloneHtmlTemplate||("<!doctype html>\n"+document.documentElement.outerHTML);
  const closeTag="<"+"/script>",scriptAssets=["./vendor/mp4-muxer.js","./vendor/webm-muxer.js","./gif-encoder.js","./animation-engine.js"];
  for(const asset of scriptAssets){
   const scriptTag='<script src="'+asset+'">'+closeTag;
   if(!html.includes(scriptTag))continue;
   const response=await fetch(new URL(asset,document.baseURI));if(!response.ok)throw Error("Не удалось встроить "+asset+" в автономный файл");
   const source=(await response.text()).replace(/<\/script/gi,"<\\/script");
   html=html.replace(scriptTag,()=>"<script>\n"+source+"\n"+closeTag);
  }
  const fontLink='<link rel="stylesheet" href="./assets/fonts/fonts.css">';
  if(html.includes(fontLink)){
   const cssResponse=await fetch(new URL("./assets/fonts/fonts.css",document.baseURI));if(!cssResponse.ok)throw Error("Не удалось встроить шрифты в автономный файл");
   let cssText=await cssResponse.text();
   const fontRefs=[...new Set(cssText.match(/url\(\.\/[^)]+\.woff2\)/g)||[])];
   for(const ref of fontRefs){
    const file=ref.slice(6,-1);
    const fontResponse=await fetch(new URL("./assets/fonts/"+file,document.baseURI));if(!fontResponse.ok)throw Error("Не удалось встроить шрифт "+file);
    const blob=new Blob([await fontResponse.blob()],{type:"font/woff2"});
    const dataUrl=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error("Ошибка чтения шрифта"));reader.readAsDataURL(blob)});
    cssText=cssText.split(ref).join('url("'+dataUrl+'")');
   }
   html=html.replace(fontLink,()=>"<style>\n"+cssText+"\n</style>");
  }
  download(new Blob([html],{type:"text/html;charset=utf-8"}),"TGRMLither-offline.html");say("Автономная HTML-версия скачана");
 }catch(error){say(error?.message||"Не удалось создать автономный HTML-файл")}
}
function openImage(){ $("imageInput").click() }
function setMode(m){
 if(!["editor","presets","shape","script","batch","video","live"].includes(m))m="editor";
 const previousMode=mode;
 if(m!==previousMode&&animationExporting){say("Сначала завершите или отмените экспорт анимации");return}
 if(m!==previousMode&&animationPlaying)animationStopPlayback(true);
 if(m!==previousMode){
  if(m!=="script"&&asciiAnimRaf)stopAsciiAnimation();
  if(temporalRaf)stopTemporal();
  if(m!=="live"&&previousMode==="live")stopLiveCamera({saveRecording:false});
  if(m!=="video"&&$("videoSource")){
    $("videoSource").pause();if(videoRaf)cancelAnimationFrame(videoRaf);videoRaf=0;if(videoGifExporting)videoGifCancelRequested=true;if(videoOfflineExporting)videoOfflineCancelRequested=true;stopVideoExport(true);
    releaseVideoFrameBuffers({includeOutput:!videoRecorder||videoRecorder.state==="inactive"});
   }
 }
 if(WORKSPACE_NAMES.includes(previousMode))saveWorkspaceSettings(previousMode);
 if(WORKSPACE_NAMES.includes(previousMode)&&animationScrubPreviewed&&animationScrubBase){
  s=cloneSettings(animationScrubBase);animationScrubPreviewed=false;animationPreviewFrame=null;animationCurrentMs=0;
 }
 mode=m;
 if(m==="video"&&previousMode!=="video"&&$("videoSource")?.readyState>=2)requestAnimationFrame(()=>renderVideoFrame());
 if(WORKSPACE_NAMES.includes(m)){
  // Re-read persisted profiles after saving the outgoing workspace. This keeps the UI
  // and localStorage authoritative if another panel or a restored project changed profiles.
  const persistedProfiles=loadStore("tgrmlithering-workspaces",null);
  if(persistedProfiles&&typeof persistedProfiles==="object")workspaceSettings=normaliseWorkspaceSettings(persistedProfiles);
  s=cloneSettings(workspaceSettings[m]);
  if(m==="shape")s.algorithm="shape";
  else if(m==="script")s.algorithm="ascii";
  else if(["shape","ascii"].includes(s.algorithm))s.algorithm=cloneSettings(workspaceSettings.editor).algorithm||"bayer4";
  workspaceSettings[m]=cloneSettings(s);
 }
 document.body.dataset.mode=m;
 document.querySelectorAll(".navbtn[data-mode]").forEach(b=>{const active=b.dataset.mode===m;b.classList.toggle("active",active);if(active)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current")});
 $("editorView").classList.toggle("hidden",["presets","batch","video","live"].includes(m));
 $("presetsView").classList.toggle("hidden",m!=="presets");
 $("batchView").classList.toggle("hidden",m!=="batch");
 $("videoView").classList.toggle("hidden",m!=="video");
 $("liveView").classList.toggle("hidden",m!=="live");
 $("inspector").classList.toggle("hidden",m==="presets");
 $("coreAlgorithmControl").classList.toggle("hidden",m==="script");
 $("algorithmStackControl").classList.toggle("hidden",["script","video","live"].includes(m));
 $("shapeControl").classList.toggle("hidden",m!=="shape");
 $("asciiControl").classList.toggle("hidden",m!=="script");
 $("exportControl").classList.toggle("hidden",["video","live"].includes(m));
 for(const scope of WORKSPACE_NAMES){
  const id=scope==="editor"?"generalEffectsControl":scope+"EffectsControl";
  const panel=$(id);if(panel)panel.classList.toggle("hidden",m!==scope);
 }
 if($("algorithmPickerField"))$("algorithmPickerField").classList.toggle("hidden",m==="shape"||m==="script");
 $("inspectorTitle").textContent=m==="script"?"Script Slayer":m==="shape"?"Shape Lab":m==="video"?"Video Lab":m==="live"?"Live Camera":m==="batch"?"Пакет":"Настройки";
 $("randomize").classList.toggle("hidden",m!=="editor");$("shuffle").classList.toggle("hidden",m!=="editor");if($("creativeActions"))$("creativeActions").classList.toggle("hidden",m!=="editor");$("topExport").classList.toggle("hidden",m==="video"||m==="live");
 renumberInspectorSections();
 if(m==="shape"){
  $("pageTitle").innerHTML='Shape Lab<span style="color:var(--acid)">.</span>';
  $("pageSubtitle").textContent="Настройте формы, распределение, тональные полосы и отдельный стек эффектов.";
  $("algorithm").value="bayer4";sync();render();
 }else if(m==="script"){
  $("pageTitle").innerHTML='Script Slayer<span style="color:var(--acid)">.</span>';
  $("pageSubtitle").textContent="48 наборов символов, собственный стек эффектов и анимируемый Neo Glow.";
  $("algorithm").value="bayer4";sync();render();
 }else if(m==="editor"){
  $("pageTitle").innerHTML='Редактор изображения<span style="color:var(--acid)">.</span>';
  $("pageSubtitle").textContent="71 стилистический режим, 27 палитр, 12 эффектов и независимый стек постобработки.";
  sync();render();
 }else if(m==="batch"){
  $("algorithm").value=s.algorithm;sync();renderBatch();
 }else if(m==="video"){
  $("algorithm").value=s.algorithm;sync();renderVideoFrame();
 }else if(m==="live"){
  $("algorithm").value=s.algorithm;sync();updateLiveUI();
 }else if(m==="presets")renderPresets();
 if(WORKSPACE_NAMES.includes(m))saveWorkspaceSettings(m);
 const animationMode=ANIMATION_MODES.includes(m);
 $("animationDock").classList.toggle("hidden",!animationMode);
 if(animationMode){animationScrubBase=cloneSettings(s);animationCurrentMs=0;animationScrubPreviewed=false;animationPreviewFrame=null;animationRefreshTrackOptions();animationRefreshUI()}
}
function drawPresetPreview(canvas,p){
 const c=canvas.getContext("2d"),w=canvas.width,h=canvas.height,cfg=p.c||{},cs=((pal[cfg.palette||"moss"]||pal.moss).c||["#10160f","#334b2b","#7a9a47","#d9efad"]).map(col=>typeof col==="string"?col:"rgb("+col.join(",")+")"),alg=cfg.algorithm||"bayer4",effects=cfg.effects||[],step=Math.max(2,Math.min(14,Math.round((Number(cfg.scale)||5)*1.25)));
 const at=i=>cs[Math.max(0,Math.min(cs.length-1,i))];
 const g=c.createLinearGradient(0,0,0,h);g.addColorStop(0,at(cs.length-1));g.addColorStop(.55,at(Math.floor(cs.length*.55)));g.addColorStop(1,at(0));c.fillStyle=g;c.fillRect(0,0,w,h);
 c.fillStyle=at(cs.length-1);c.beginPath();c.arc(208,38,25,0,Math.PI*2);c.fill();
 c.fillStyle=at(Math.floor(cs.length*.6));c.beginPath();c.moveTo(0,104);c.lineTo(58,54);c.lineTo(120,108);c.lineTo(190,66);c.lineTo(262,114);c.lineTo(300,88);c.lineTo(300,h);c.lineTo(0,h);c.closePath();c.fill();
 c.fillStyle=at(Math.floor(cs.length*.3));c.beginPath();c.moveTo(0,124);c.lineTo(72,86);c.lineTo(152,128);c.lineTo(226,92);c.lineTo(300,126);c.lineTo(300,h);c.lineTo(0,h);c.closePath();c.fill();
 if(["halftone","shape","beehive","clustered4","clustered8"].includes(alg)){
  const cell=Math.max(4,step);c.fillStyle=at(cs.length-1);
  for(let y=3;y<h;y+=cell)for(let x=3;x<w;x+=cell){const light=1-y/h;if(light>.12){c.globalAlpha=.28+light*.5;c.beginPath();c.arc(x,y,cell*.12+light*cell*.35,0,Math.PI*2);c.fill()}}c.globalAlpha=1;
 }else if(alg==="ascii"){
  c.font="700 8px ui-monospace,monospace";c.textBaseline="middle";const glyphs=cfg.asciiSet==="binaryBlocks"?"01░▒▓█":cfg.asciiSet==="blocks"?"█▓▒░ ":"@%#*+=-:.";
  for(let y=5,i=0;y<h;y+=9,i++)for(let x=0,j=0;x<w;x+=6,j++){c.globalAlpha=.25+.55*((Math.sin(x*.04+i*.6)+1)/2);c.fillStyle=at(cs.length-1);c.fillText(glyphs[(i*7+j*3+Math.floor(y/9))%glyphs.length],x,y)}c.globalAlpha=1;
 }else if(alg==="crosshatch"||alg==="diagonal"){
  c.strokeStyle=at(cs.length-1);c.globalAlpha=.42;c.lineWidth=1;
  for(let y=4;y<h;y+=7){c.beginPath();c.moveTo(0,y+Math.sin(y)*2);c.lineTo(w,y-6);c.stroke()}
  if(alg==="crosshatch")for(let x=-20;x<w;x+=11){c.beginPath();c.moveTo(x,h);c.lineTo(x+50,80);c.stroke()}c.globalAlpha=1;
 }else if(alg.startsWith("glitch")){
  c.save();c.globalAlpha=.28;c.fillStyle=at(cs.length-2);for(let i=0;i<5;i++)c.fillRect((i*73)%w,(i*29)%h,40+i*12,7+i%3);c.fillStyle=at(cs.length-1);for(let i=0;i<4;i++)c.fillRect((i*53+17)%w,(i*41+15)%h,24+i*9,5);c.restore();
 }else if(["special_thermal","special_cmyk","pixel"].includes(alg)){
  const colors=alg==="special_thermal"?["#ff6414","#ecd550","#1cb1a8","#2c3f9f"]:alg==="special_cmyk"?["#00a8e0","#e6007e","#f2d400","#1d1d1b"]:[at(cs.length-1),at(Math.max(0,cs.length-2)),at(0)];
  for(let y=0;y<h;y+=step)for(let x=0;x<w;x+=step){c.fillStyle=colors[((x/step|0)+(y/step|0)*3+((p.id||p.name||"x").charCodeAt(0)))%colors.length];c.globalAlpha=.55;c.fillRect(x,y,step-1,step-1)}c.globalAlpha=1;
 }else{
  const colors=cs;for(let y=0;y<h;y+=step)for(let x=0;x<w;x+=step){const k=Math.floor((x/w*.55+y/h*.45+((x/step+y/step)%2)*.12)*(colors.length));c.fillStyle=colors[Math.max(0,Math.min(colors.length-1,k))];c.fillRect(x,y,step-1,step-1)}
 }
 if(effects.includes("glow")||effects.includes("epsilon")){const rg=c.createRadialGradient(208,38,4,208,38,86);rg.addColorStop(0,at(cs.length-1));rg.addColorStop(1,"rgba(0,0,0,0)");c.save();c.globalCompositeOperation="screen";c.globalAlpha=.55;c.fillStyle=rg;c.fillRect(0,0,w,h);c.restore()}
 if(effects.includes("scanlines")||alg.includes("scanline")||effects.includes("crtBend")){c.save();c.globalAlpha=.2;c.fillStyle="#050505";for(let y=1;y<h;y+=4)c.fillRect(0,y,w,1);c.restore()}
 if(effects.includes("vignette")||effects.includes("crtBend")){const rg=c.createRadialGradient(w/2,h/2,30,w/2,h/2,w*.72);rg.addColorStop(.5,"rgba(0,0,0,0)");rg.addColorStop(1,"rgba(0,0,0,.55)");c.fillStyle=rg;c.fillRect(0,0,w,h)}
 if(effects.includes("noise")){c.save();c.globalAlpha=.14;for(let i=0;i<180;i++){const x=((i*97+p.id.length*31)%w),y=((i*53+p.id.charCodeAt(1)*17)%h);c.fillStyle=i%2?at(cs.length-1):at(0);c.fillRect(x,y,1,1)}c.restore()}
}
function applyPreset(p){
 if(!p||!p.c||typeof p.c!=="object")return false;
 const target=p.c?.workspace==="script"||p.c?.algorithm==="ascii"?"script":p.c?.workspace==="shape"||p.c?.algorithm==="shape"?"shape":"editor";
 setMode(target);
 s=cloneSettings({...def,...p.c});
 if(target==="script")s.algorithm="ascii";else if(target==="shape")s.algorithm="shape";else if(["shape","ascii"].includes(s.algorithm))s.algorithm="bayer4";
 workspaceSettings[target]=cloneSettings(s);store("tgrmlithering-workspaces",workspaceSettings);
 sync();render();if(target==="script")updateGlyphPreview();say("Пресет: "+p.name);
 return true;
}
function makeCard(p){
 const b=document.createElement("button");b.type="button";b.className="preset";b.dataset.preset=p.id||"";
 const art=document.createElement("div");art.className="previewart";const c=document.createElement("canvas");c.width=300;c.height=145;drawPresetPreview(c,p);art.append(c);
 const info=document.createElement("div");info.className="presetinfo";info.innerHTML='<span class="ptag"></span><div class="presetname"></div><div class="presetdesc"></div>';
 info.querySelector(".ptag").textContent=p.tag||"MY PRESET";info.querySelector(".presetname").textContent=p.name;info.querySelector(".presetdesc").textContent=p.desc||"Моя конфигурация";
 b.append(art,info);
 b.onclick=()=>applyPreset(p);
 return b;
}

function renderPresets(){
 const search=$("presetSearch");
 if(search&&search.dataset.bound!=="true"){search.dataset.bound="true";search.addEventListener("input",renderPresets)}
 const query=(search?.value||"").trim().toLocaleLowerCase();
 const matches=(...values)=>values.filter(Boolean).join(" ").toLocaleLowerCase().includes(query);
 const categories=$("presetCategories");
 if(categories){
  categories.innerHTML="";
  PRESET_CATS.forEach(([key,label])=>{const button=document.createElement("button");button.type="button";button.className="preset-cat"+(activePresetCategory===key?" active":"");button.textContent=label;button.setAttribute("aria-pressed",String(activePresetCategory===key));button.dataset.presetCat=key;button.onclick=()=>{activePresetCategory=key;renderPresets()};categories.append(button)});
 }
 const grid=$("presetGrid");grid.innerHTML="";
 const visiblePresets=presets.filter(p=>matches(p.name,p.desc,p.tag,PRESET_CATS.find(([key])=>key===(p.cat||"dither"))?.[1])&&(activePresetCategory==="all"||(p.cat||"dither")===activePresetCategory));
 visiblePresets.forEach(p=>grid.append(makeCard(p)));
 if(!visiblePresets.length){const empty=document.createElement("div");empty.className="stack-empty";empty.textContent="В этой категории пока нет пресетов по запросу. Выберите «Все» или измените поиск.";grid.append(empty)}
 const stored=loadStore("ditherlab-presets",[]);
 custom=Array.isArray(stored)?stored.filter(p=>p&&typeof p.name==="string"&&p.c&&typeof p.c==="object").slice(0,100):[];
 const box=$("customPresets");box.innerHTML="";
 if(!custom.length){
  box.textContent=query?"Нет совпадений в пользовательских пресетах.":"Здесь появятся ваши пользовательские комбинации.";
  box.style.color="var(--muted)";box.style.fontSize="10px";return;
 }
 const visibleCustom=custom.map((p,i)=>({p,i})).filter(({p})=>matches(p.name,p.desc,p.workspace));
 if(!visibleCustom.length){
  box.textContent="Нет пользовательских пресетов по запросу.";box.style.color="var(--muted)";box.style.fontSize="10px";return;
 }
 visibleCustom.forEach(({p,i})=>{
  const row=document.createElement("div");row.className="fileitem";
  const txt=document.createElement("div");txt.className="filetext";txt.innerHTML="<b></b><small>Пользовательский пресет</small>";txt.querySelector("b").textContent=p.name;
  const use=document.createElement("button");use.className="btn sm";use.textContent="Применить";
  use.onclick=()=>{
   const target=WORKSPACE_NAMES.includes(p.workspace)?p.workspace:"editor";setMode(target);s=cloneSettings({...def,...p.c});
   if(target==="shape")s.algorithm="shape";if(target==="script")s.algorithm="ascii";
   if(["shape","ascii"].includes(s.algorithm)&&target!=="shape"&&target!=="script")s.algorithm="bayer4";
   workspaceSettings[target]=cloneSettings(s);store("tgrmlithering-workspaces",workspaceSettings);sync();render();say("Пресет применён");
  };
  const del=document.createElement("button");del.className="btn sm";del.textContent="×";del.title="Удалить пользовательский пресет";
  del.onclick=()=>{const next=custom.filter((item,index)=>index!==i);if(!store("ditherlab-presets",next))return;custom=next;renderPresets()};
  row.append(txt,use,del);box.append(row);
 });
}
function savePreset(){ $("modalTitle").textContent="Сохранить пресет";$("modal").classList.remove("hidden");$("presetName").value="";$("presetName").focus();$("modalSave").onclick=()=>{let name=$("presetName").value.trim();if(!name){say("Введите название");return}const stored=loadStore("ditherlab-presets",[]),base=Array.isArray(stored)?stored.filter(p=>p&&typeof p.name==="string"&&p.c&&typeof p.c==="object").slice(0,99):[],next=[{name:name.slice(0,48),desc:"Пользовательская комбинация",workspace:WORKSPACE_NAMES.includes(mode)?mode:"editor",c:cloneSettings(s)},...base];if(!store("ditherlab-presets",next))return;custom=next;$("modal").classList.add("hidden");renderPresets();say("Пресет сохранён")}}
function renderBatch(){let box=$("batchList");box.innerHTML="";const hasBatchResults=!!$("batchResults")?.querySelector(".fileitem");if($("batchProgressCount")&&!batchRunning&&!hasBatchResults)$("batchProgressCount").textContent=batch.length+" выбрано";if($("batchProgressLabel")&&!batchRunning&&!hasBatchResults){if(!batch.length)$("batchProgressLabel").textContent="Ожидает файлов";else $("batchProgressLabel").textContent="Готово к обработке"}if(!batch.length){box.textContent="Выбранные файлы появятся здесь.";box.style.color="var(--muted)";box.style.fontSize="10px";return}batch.forEach((f,i)=>{let row=document.createElement("div");row.className="fileitem";let icon=document.createElement("div");icon.className="fileicon";icon.textContent="▧";let txt=document.createElement("div");txt.className="filetext";txt.innerHTML="<b></b><small></small>";txt.querySelector("b").textContent=f.name;txt.querySelector("small").textContent=(f.size/1048576).toFixed(2)+" MB";let rm=document.createElement("button");rm.className="btn sm";rm.textContent="×";rm.disabled=batchRunning;rm.onclick=()=>{if(batchRunning)return;batch.splice(i,1);renderBatch()};row.append(icon,txt,rm);box.append(row)})}
function addBatch(files){if(batchRunning){say("Дождитесь завершения пакетной обработки");return}const images=Array.from(files).filter(f=>f.type.startsWith("image/")),available=Math.max(0,MAX_BATCH_FILES-batch.length),accepted=images.slice(0,available);batch.push(...accepted);$("batchProgress").style.width="0%";$("batchProgressTrack").setAttribute("aria-valuenow","0");$("batchProgressCount").textContent=batch.length+" выбрано";$("batchProgressLabel").textContent=batch.length?"Готово к обработке":"Ожидает файлов";renderBatch();if(images.length>accepted.length)say("Ограничение пакетной обработки — "+MAX_BATCH_FILES+" изображений; добавлено "+accepted.length);else say(accepted.length?"Добавлено файлов: "+accepted.length:"Выберите файлы изображений")}
function revokeBatchDownloadUrls(){for(const url of batchDownloadUrls)URL.revokeObjectURL(url);batchDownloadUrls=[];resourceMetrics.batchResultUrls=0}
function batchNamePart(value){return String(value||"").replace(/[\\/:*?"<>|\u0000-\u001f]+/g,"-").replace(/\s+/g," ").trim().slice(0,32)}
function batchRenderOptions(){
 const format=["png","jpeg","webp"].includes($("batchFormat")?.value)?$("batchFormat").value:"png";
 return {
  format,ext:format==="jpeg"?"jpg":format,mime:format==="jpeg"?"image/jpeg":format==="webp"?"image/webp":"image/png",
  quality:clamp(Math.round(Number($("batchQuality")?.value)||92),60,100)/100,
  scale:clamp(Math.round(Number($("batchScale")?.value)||1),1,4),
  concurrency:clamp(Math.round(Number($("batchConcurrency")?.value)||2),1,4),
  prefix:batchNamePart($("batchPrefix")?.value),suffix:batchNamePart($("batchSuffix")?.value)
 };
}
function updateBatchOutputUI(){
 const opt=batchRenderOptions(),field=$("batchQualityField");
 if(field)field.classList.toggle("hidden",opt.format==="png");
 const quality=$("batchQuality"),qualityValue=$("batchQualityV");
 if(quality&&qualityValue)qualityValue.textContent=quality.value+"%";
 const hint=$("batchOutputHint");
 if(hint)hint.textContent="Формат: "+opt.format.toUpperCase()+" · масштаб "+opt.scale+"× · параллельно: "+opt.concurrency+" · имена вида "+(opt.prefix||"")+"имя-TGRMLither"+(opt.suffix||"")+"."+opt.ext+(opt.format==="png"?"":" · качество "+Math.round(opt.quality*100)+"%");
}
function uniqueBatchFilename(fileName,usedNames,options){
 const opt=options||{},prefix=opt.prefix||"",suffix=opt.suffix||"",ext=opt.ext||"png";
 const root=prefix+slug(fileName.replace(/\.[^.]+$/,""))+"-TGRMLither"+suffix;
 let name=root+"."+ext,serial=2;
 while(usedNames.has(name.toLowerCase()))name=root+"-"+serial++ +"."+ext;
 usedNames.add(name.toLowerCase());return name;
}
function fileCanvas(f,signal){
 return new Promise((resolve,reject)=>{
  const url=URL.createObjectURL(f),im=new Image();let settled=false,timer=0;
  const cleanup=()=>{
   if(settled)return false;settled=true;clearTimeout(timer);
   if(signal)signal.removeEventListener("abort",abort);
   im.onload=null;im.onerror=null;im.onabort=null;URL.revokeObjectURL(url);return true;
  };
  const abort=()=>{
   if(!cleanup())return;
   try{im.src=""}catch(error){}
   reject(new DOMException("Загрузка изображения отменена","AbortError"));
  };
  if(signal?.aborted){abort();return}
  if(signal)signal.addEventListener("abort",abort,{once:true});
  im.onload=()=>{
   if(!cleanup())return;
   try{resolve(canvasFromImage(im))}catch(error){reject(error)}
  };
  im.onerror=()=>{if(cleanup())reject(Error("Не удалось открыть файл изображения. Проверьте формат и целостность файла."))};
  im.onabort=()=>{if(cleanup())reject(new DOMException("Загрузка изображения отменена","AbortError"))};
  timer=setTimeout(()=>{
   if(!cleanup())return;
   try{im.src=""}catch(error){}
   reject(new Error("Декодирование изображения превысило лимит времени. Попробуйте уменьшить файл."));
  },imageDecodeTimeoutMs);
  im.src=url;
 });
}
let imageLoadController=null,imageLoadGeneration=0;
function setImageLoading(loading,title="Открываем изображение…",detail="Файл обрабатывается локально"){
 const stage=$("stage"),overlay=$("imageLoading");
 if(!stage||!overlay)return;
 stage.classList.toggle("is-loading",loading);stage.setAttribute("aria-busy",String(loading));
 overlay.classList.toggle("hidden",!loading);
 if(loading){$("imageLoadingTitle").textContent=title;$("imageLoadingDetail").textContent=detail}
}
function formatFileSize(bytes){
 if(!Number.isFinite(bytes)||bytes<0)return "";
 if(bytes<1024)return bytes+" Б";
 const units=["КБ","МБ","ГБ"];let value=bytes/1024,index=0;
 while(value>=1024&&index<units.length-1){value/=1024;index++}
 return value.toFixed(value>=10?0:1)+" "+units[index];
}
async function loadImageFile(file,successMessage=""){
 if(!file)return false;
 const isSvg=file.type==="image/svg+xml"||/\.svg$/i.test(file.name||"");if(!String(file.type||"").startsWith("image/")&&!isSvg){say("Выберите файл изображения (PNG, JPEG, WebP, GIF, BMP или SVG)");return false}
 if(!Number.isFinite(Number(file.size))||file.size>MAX_IMAGE_FILE_BYTES){say("Файл изображения больше 128 МБ. Уменьшите файл и повторите загрузку.");return false}
 if(imageLoadController)imageLoadController.abort();
 const controller=new AbortController(),generation=++imageLoadGeneration;
 imageLoadController=controller;
 const name=String(file.name||"изображение").slice(0,100);
 setImageLoading(true,"Открываем "+name+"…",formatFileSize(file.size)+" · декодирование на устройстве");
 await new Promise(resolve=>requestAnimationFrame(()=>resolve()));
 try{
  const canvas=isSvg?await safeSvgFileCanvas(file,controller.signal):await fileCanvas(file,controller.signal);
  if(controller.signal.aborted||generation!==imageLoadGeneration)return false;
  loadImage(canvas,name,false);
  quickStartComplete("image");
  if(successMessage)say(successMessage);
  return true;
 }catch(error){
  if(!controller.signal.aborted&&generation===imageLoadGeneration){
   const message=error&&error.message&&error.message.length<160?error.message:"Не удалось открыть изображение. Файл может быть повреждён или слишком велик.";
   say(message);
  }
  return false;
 }finally{
  if(generation===imageLoadGeneration){setImageLoading(false);imageLoadController=null}
 }
}
function zipCrc32Table(){let table=zipCrc32.table;if(!table){table=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=(c&1)?(0xedb88320^(c>>>1)):(c>>>1);table[n]=c>>>0}zipCrc32.table=table}return table}
function zipCrc32(bytes){const table=zipCrc32Table();let crc=0xffffffff;for(const byte of bytes)crc=table[(crc^byte)&255]^(crc>>>8);return (crc^0xffffffff)>>>0}
async function zipCrc32Blob(blob){
 const table=zipCrc32Table();let crc=0xffffffff;
 const reader=blob.stream().getReader();
 while(true){const {value,done}=await reader.read();if(done)break;for(let i=0;i<value.length;i++)crc=table[(crc^value[i])&255]^(crc>>>8)}
 return (crc^0xffffffff)>>>0;
}
function batchReportText(){
 const slots=(batchLastSlots||[]).filter(Boolean);if(!slots.length)return "";
 const opt=batchRenderOptions(),ok=slots.filter(slot=>slot.ok).length,failed=slots.length-ok;
 const lines=["TGRMLither — пакетный отчёт","Создан: "+new Date().toISOString(),"Формат: "+opt.format.toUpperCase()+" · масштаб "+opt.scale+"× · качество "+Math.round(opt.quality*100)+"% · параллельно файлов: "+opt.concurrency,"Обработано: "+slots.length+" · готово: "+ok+" · ошибок: "+failed,""];
 slots.forEach((slot,index)=>{
  if(slot.ok)lines.push((index+1)+". "+slot.sourceName+" → "+slot.name+" · Готово · "+opt.format.toUpperCase()+" · "+slot.width+" × "+slot.height+" px · "+formatFileSize(slot.blob.size)+(slot.note||""));
  else lines.push((index+1)+". "+slot.sourceName+" · ОШИБКА: "+slot.message);
 });
 return lines.join("\r\n");
}
function downloadBatchReport(){
 const slots=(batchLastSlots||[]).filter(Boolean);if(!slots.length){say("Сначала обработайте изображения");return}
 const text=batchReportText();if(!text){say("Отчёт пуст");return}
 download(new Blob([text],{type:"text/plain;charset=utf-8"}),"TGRMLither-batch-report.txt");
 say("Отчёт по пакету сохранён · "+slots.length+" файлов");
}
async function buildZipArchive(entries,onProgress){
 if(entries.length>65535)throw Error("ZIP ограничен 65 535 файлами");
 const encoder=new TextEncoder(),limit=64*1024*1024;
 const totalBytes=entries.reduce((sum,entry)=>sum+(entry&&entry.blob?entry.blob.size:0),0);
 const projectedSize=22+entries.reduce((sum,entry)=>sum+76+encoder.encode(String(entry.name)).length*2,0)+totalBytes;
 if(projectedSize>limit)throw Error("ZIP с учётом заголовков будет больше 64 МБ. Разделите пакет на несколько частей");
 const seenNames=new Set();for(const entry of entries){const key=String(entry.name).toLowerCase();if(seenNames.has(key))throw Error("В пакете повторяются имена файлов: "+entry.name);seenNames.add(key)}
 const parts=[],centralParts=[];let offset=0;
 const now=new Date(),dosTime=(now.getHours()<<11)|(now.getMinutes()<<5)|Math.floor(now.getSeconds()/2),dosDate=((Math.max(1980,now.getFullYear())-1980)<<9)|((now.getMonth()+1)<<5)|now.getDate();
 for(let index=0;index<entries.length;index++){
  const entry=entries[index],blob=entry.blob,name=encoder.encode(entry.name),size=blob.size,crc=await zipCrc32Blob(blob);
  if(name.length>65535||size>0xffffffff||offset+size>0xffffffff)throw Error("Файл не помещается в стандартный ZIP-архив");
  const local=new Uint8Array(30+name.length),lv=new DataView(local.buffer);
  lv.setUint32(0,0x04034b50,true);lv.setUint16(4,20,true);lv.setUint16(6,0x0800,true);lv.setUint16(8,0,true);lv.setUint16(10,dosTime,true);lv.setUint16(12,dosDate,true);
  lv.setUint32(14,crc,true);lv.setUint32(18,size,true);lv.setUint32(22,size,true);lv.setUint16(26,name.length,true);lv.setUint16(28,0,true);local.set(name,30);
  const central=new Uint8Array(46+name.length),cv=new DataView(central.buffer);
  cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,0x0800,true);cv.setUint16(10,0,true);
  cv.setUint16(12,dosTime,true);cv.setUint16(14,dosDate,true);cv.setUint32(16,crc,true);cv.setUint32(20,size,true);cv.setUint32(24,size,true);
  cv.setUint16(28,name.length,true);cv.setUint16(30,0,true);cv.setUint16(32,0,true);cv.setUint16(34,0,true);cv.setUint16(36,0,true);cv.setUint32(38,0,true);cv.setUint32(42,offset,true);central.set(name,46);
  parts.push(local,blob);centralParts.push(central);offset+=local.length+size;
  if(onProgress){onProgress(index+1,entries.length,entry);await new Promise(resolve=>setTimeout(resolve,0));}
 }
 const centralOffset=offset,centralSize=centralParts.reduce((sum,part)=>sum+part.length,0),end=new Uint8Array(22),ev=new DataView(end.buffer),count=entries.length;
 ev.setUint32(0,0x06054b50,true);ev.setUint16(4,0,true);ev.setUint16(6,0,true);ev.setUint16(8,count,true);ev.setUint16(10,count,true);ev.setUint32(12,centralSize,true);ev.setUint32(16,centralOffset,true);ev.setUint16(20,0,true);
 return new Blob([...parts,...centralParts,end],{type:"application/zip"});
}
async function downloadBatchArchive(){
 if(!batchResultsData.length){say("Сначала обработайте изображения");return}
 const button=$("downloadBatchZip");button.disabled=true;button.textContent="Собираю ZIP…";
 try{
  const blob=await buildZipArchive(batchResultsData,(current,total)=>{button.textContent="ZIP · "+current+" / "+total});
  download(blob,"TGRMLither-batch.zip");say("ZIP готов · "+batchResultsData.length+" файлов");
 }catch(err){say(err&&err.message?err.message:"Не удалось создать ZIP-архив")}
 finally{button.textContent="↓ Скачать всё ZIP";button.disabled=batchResultsData.length===0}
}
async function runBatch(){
 if(batchRunning)return;
 if(!batch.length){say("Сначала добавьте файлы");return}
 batchRunning=true;batchCancelRequested=false;
 const files=batch.slice();
 $("runBatch").disabled=true;$("clearBatch").disabled=true;$("batchBrowse").disabled=true;$("batchInput").disabled=true;
 for(const id of ["batchFormat","batchQuality","batchScale","batchConcurrency","batchPrefix","batchSuffix"])if($(id))$(id).disabled=true;
 $("cancelBatch").hidden=false;$("cancelBatch").disabled=false;
 $("batchProgress").style.width="0%";$("batchProgressTrack").setAttribute("aria-valuenow","0");$("batchProgressLabel").textContent="Обработка файлов…";$("batchProgressCount").textContent="0 / "+files.length;
 $("downloadBatchZip").disabled=true;$("batchReport").disabled=true;revokeBatchDownloadUrls();$("batchResults").innerHTML="";batchResultsData=[];batchLastSlots=[];batchResultsBytes=0;resourceMetrics.batchResultBytes=0;
 document.body.dataset.batchProcessingEngine="main";
 const cfg=cloneSettings(s),usedNames=new Set(),opt=batchRenderOptions(),names=files.map(file=>uniqueBatchFilename(file.name,usedNames,opt));
 const slots=new Array(files.length).fill(null);batchLastSlots=slots;
 const concurrency=clamp(opt.concurrency,1,4);
 let nextIndex=0,completed=0,succeeded=0,failed=0;
 const renderResults=()=>{
  const box=$("batchResults");box.innerHTML="";batchResultsData=[];
  for(let index=0;index<slots.length;index++){
   const slot=slots[index];if(!slot)continue;
   const row=document.createElement("div"),text=document.createElement("div");row.className="fileitem";text.className="filetext";
   const strong=document.createElement("b"),small=document.createElement("small");strong.textContent=slot.sourceName;text.append(strong,small);
   if(slot.ok){
    small.textContent="Готово · "+opt.format.toUpperCase()+" · "+slot.width+" × "+slot.height+(slot.note||"");
    const link=document.createElement("a");link.className="btn sm";link.textContent="↓ "+opt.format.toUpperCase();link.href=slot.url;link.download=slot.name;row.append(text,link);
    batchResultsData.push({name:slot.name,blob:slot.blob});
   }else{small.textContent="Ошибка: "+slot.message;row.append(text)}
   box.append(row);
  }
  $("downloadBatchZip").disabled=batchRunning||batchResultsData.length===0;
  $("batchReport").disabled=batchRunning||!slots.some(Boolean);
 };
 const updateProgress=()=>{
  const progress=Math.round(completed/files.length*100);
  $("batchProgress").style.width=progress+"%";$("batchProgressTrack").setAttribute("aria-valuenow",String(progress));
  $("batchProgressCount").textContent=completed+" / "+files.length;$("batchProgressLabel").textContent="Обработано "+completed+" из "+files.length;
 };
 const processFile=async index=>{
  const f=files[index];let image=null,slot=null;
  try{
   let blob=null,width=0,height=0;image=await fileCanvas(f);
   const outputWidth=Math.max(1,Math.round(image.width*opt.scale)),outputHeight=Math.max(1,Math.round(image.height*opt.scale));
   if(outputWidth*outputHeight>MAX_SOURCE_PIXELS)throw Error("Результат "+outputWidth+" × "+outputHeight+" px превышает лимит 24 Мп. Уменьшите масштаб.");
   const workerEligible=processingWorker&&shouldUseProcessingWorker(image);
   if(workerEligible&&opt.scale===1){
    document.body.dataset.batchProcessingEngine="worker";
    try{
     const bitmap=await createWorkerBitmap(image);
     const result=await workerRequest({type:"process",kind:"batch",bitmap,cfg,paletteColors:paletteColorsFor(cfg),outputType:"blob",mimeType:opt.mime,quality:opt.quality},[bitmap]);
     blob=result.blob;width=result.width;height=result.height;
    }catch(workerError){document.body.dataset.batchProcessingEngine="main";if(processingWorker)disableProcessingWorker(workerError);blob=null}
   }else if(workerEligible){
    document.body.dataset.batchProcessingEngine="worker";
    try{
     const bitmap=await createWorkerBitmap(image);
     const result=await workerRequest({type:"process",kind:"batch",bitmap,cfg,paletteColors:paletteColorsFor(cfg)},[bitmap]);
     let scaled=null;
     try{
      scaled=document.createElement("canvas");scaled.width=outputWidth;scaled.height=outputHeight;
      const context=scaled.getContext("2d");if(!context)throw Error("Не удалось создать холст для масштабирования");
      context.imageSmoothingEnabled=false;context.drawImage(result.bitmap,0,0,outputWidth,outputHeight);
      blob=await new Promise(resolve=>scaled.toBlob(resolve,opt.mime,opt.quality));width=outputWidth;height=outputHeight;
     }finally{if(scaled)releaseCanvasBuffer(scaled);closeImageBitmap(result.bitmap)}
    }catch(workerError){document.body.dataset.batchProcessingEngine="main";if(processingWorker)disableProcessingWorker(workerError);blob=null}
   }
   if(!blob){
    const canvas=renderProcessingCanvas(image,cfg,"batch");
    try{
     let source=canvas;
     if(canvas.width!==outputWidth||canvas.height!==outputHeight){
      const scaled=document.createElement("canvas");scaled.width=outputWidth;scaled.height=outputHeight;
      const context=scaled.getContext("2d");if(!context)throw Error("Не удалось создать холст для масштабирования");
      context.imageSmoothingEnabled=false;context.drawImage(canvas,0,0,outputWidth,outputHeight);source=scaled;
     }
     try{blob=await new Promise(resolve=>source.toBlob(resolve,opt.mime,opt.quality))}
     finally{if(source!==canvas)releaseCanvasBuffer(source)}
     width=outputWidth;height=outputHeight;
    }finally{releaseCanvasBuffer(canvas)}
   }
   if(!blob)throw Error("Не удалось закодировать "+opt.format.toUpperCase());
   if(batchResultsBytes+blob.size>MAX_BATCH_RESULT_BYTES){batchCancelRequested=true;throw Error("Пакет превысил лимит результатов 128 МБ. Скачайте готовые файлы и обработайте остаток отдельно.");}
   const url=URL.createObjectURL(blob);batchDownloadUrls.push(url);batchResultsBytes+=blob.size;resourceMetrics.batchResultBytes=batchResultsBytes;resourceMetrics.batchResultUrls=batchDownloadUrls.length;
   slot={ok:true,sourceName:f.name,name:names[index],blob,url,width,height,note:image.tgrmlitherDownscaled?" · уменьшено для обработки":""};
  }catch(error){slot={ok:false,sourceName:f.name,message:error&&error.message?String(error.message).slice(0,160):"не удалось обработать файл"}}
  finally{releaseCanvasBuffer(image,{source:true})}
  slots[index]=slot;
  if(slot.ok)succeeded++;else failed++;
  completed++;renderResults();updateProgress();
  await new Promise(resolve=>setTimeout(resolve,10));
 };
 const worker=async()=>{
  while(!batchCancelRequested){
   const index=nextIndex++;
   if(index>=files.length||batchCancelRequested)return;
   await processFile(index);
  }
 };
 try{
  await Promise.all(Array.from({length:Math.min(concurrency,files.length)},()=>worker()));
  const cancelled=batchCancelRequested&&succeeded+failed<files.length;
  $("batchProgressLabel").textContent=cancelled?"Обработка остановлена":failed?"Завершено с ошибками":"Обработка завершена";
  say(cancelled?"Обработка остановлена: "+succeeded+" успешно, "+failed+" с ошибкой":failed?"Обработка завершена: "+succeeded+" успешно, "+failed+" с ошибкой":"Пакетная обработка завершена · "+succeeded+" файлов");
 }finally{
  batchRunning=false;batchCancelRequested=false;$("cancelBatch").hidden=true;$("cancelBatch").disabled=false;
  for(const id of ["runBatch","clearBatch","batchBrowse","batchInput","batchFormat","batchQuality","batchScale","batchConcurrency","batchPrefix","batchSuffix"]){const el=$(id);if(el)el.disabled=false}
  $("downloadBatchZip").disabled=batchResultsData.length===0;$("batchReport").disabled=!slots.some(Boolean);renderBatch();
 }
}
let activeProjectReader=null,projectLoadGeneration=0;
function loadProject(f){
 if(!f)return;
 if(animationExporting){say("Сначала завершите или отмените экспорт анимации");return}
 if(animationPlaying)animationStopPlayback(true);
 if(!Number.isFinite(Number(f.size))||f.size>MAX_PROJECT_FILE_BYTES){say("Файл проекта превышает лимит 160 МБ");return}
 if(activeProjectReader)try{activeProjectReader.abort()}catch(error){}
 const generation=++projectLoadGeneration,r=new FileReader();
 activeProjectReader=r;
 let finished=false,readTimer=0;
 const finishRead=()=>{
  if(finished)return false;
  finished=true;clearTimeout(readTimer);
  if(activeProjectReader===r)activeProjectReader=null;
  r.onload=null;r.onerror=null;r.onabort=null;
  return true;
 };
 r.onerror=()=>{if(finishRead()&&generation===projectLoadGeneration)say("Не удалось прочитать файл проекта")};
 r.onabort=()=>{if(finishRead()&&generation===projectLoadGeneration)say("Чтение файла проекта отменено")};
 r.onload=()=>{
  if(!finishRead()||generation!==projectLoadGeneration)return;
  let p,target,loadedSettings,loadedAnimation;
  try{
   if(typeof r.result!=="string")throw Error("read");
   p=JSON.parse(r.result);
   if(!p||typeof p!=="object"||!["tgrmlither-project","tgrmlithering-project","ditherlab-project"].includes(p.format)||typeof p.source!=="string"||p.source.length>MAX_PROJECT_FILE_BYTES||!/^data:image\/(?:png|jpeg|webp);base64,/i.test(p.source))throw Error("project");
   const projectVersion=Number(p.schemaVersion??p.version??1);
   if(!Number.isFinite(projectVersion)||projectVersion<1||projectVersion>PROJECT_SCHEMA_VERSION)throw Error("project-version");
   target=WORKSPACE_NAMES.includes(p.workspace)?p.workspace:p.settings?.algorithm==="ascii"?"script":p.settings?.algorithm==="shape"?"shape":"editor";
   loadedSettings=cloneSettings(p.settings||def);loadedAnimation=p.animation===undefined?AnimationEngine.createClip():AnimationEngine.normalise(p.animation);
   if(target==="shape")loadedSettings.algorithm="shape";
   if(target==="script")loadedSettings.algorithm="ascii";
  }catch(error){say("Неверный файл проекта");return}
  const image=new Image();let decodeFinished=false,decodeTimer=0;
  const finishDecode=()=>{
   if(decodeFinished)return false;
   decodeFinished=true;clearTimeout(decodeTimer);
   image.onload=null;image.onerror=null;
   return true;
  };
  image.onload=()=>{
   if(!finishDecode()||generation!==projectLoadGeneration)return;
   let canvas;
   try{canvas=canvasFromImage(image)}catch(error){say("Изображение проекта слишком велико или не поддерживается");return}
   const previousMode=mode;
   if(WORKSPACE_NAMES.includes(mode))saveWorkspaceSettings(mode);
   const currentWorkspaces=workspaceSettings;
   setMode("presets");
   const nextWorkspaces=normaliseWorkspaceSettings(p.workspaces&&typeof p.workspaces==="object"?p.workspaces:currentWorkspaces);
   nextWorkspaces[target]=cloneSettings(loadedSettings);
   if(!storeTransaction([["tgrmlithering-workspaces",nextWorkspaces],[ANIMATION_STORAGE_KEY,loadedAnimation]])){
    setMode(previousMode);
    say("Проект не открыт: настройки или анимацию не удалось безопасно сохранить");
    return;
   }
   animationClip=loadedAnimation;workspaceSettings=nextWorkspaces;
   const projectName=typeof p.sourceName==="string"&&p.sourceName.trim()?p.sourceName.slice(0,160):"project";
   loadImage(canvas,projectName,false);
   quickStartComplete("image");
   setMode(target);sync();render();animationScrubBase=cloneSettings(s);animationCurrentMs=0;animationRefreshTrackOptions();animationRefreshUI();
   say(imageResizeMessage(canvas)||"Проект открыт");
  };
  image.onerror=()=>{if(finishDecode()&&generation===projectLoadGeneration)say("Не удалось открыть изображение проекта")};
  decodeTimer=setTimeout(()=>{
   if(!finishDecode())return;
   if(generation===projectLoadGeneration)say("Декодирование проекта превысило лимит времени. Текущая работа сохранена.");
  },imageDecodeTimeoutMs);
  image.src=p.source;
 };
 try{
  r.readAsText(f);
  readTimer=setTimeout(()=>{
   if(!finishRead())return;
   try{r.abort()}catch(error){}
   if(generation===projectLoadGeneration)say("Чтение проекта превысило лимит времени");
  },45000);
 }catch(error){finishRead();say("Не удалось прочитать файл проекта")}
}
async function copyResult(){try{await waitForProcessingPreview();let blob=await new Promise(r=>out.toBlob(r,"image/png"));await navigator.clipboard.write([new ClipboardItem({"image/png":blob})]);quickStartComplete("export");say("Изображение скопировано")}catch(e){say("Копирование недоступно. Скачайте PNG.")}}

let asciiAnimRaf=0,asciiAnimBase=0,asciiAnimGlowBase=0,asciiAnimStart=0,asciiRecorder=null,asciiChunks=[],asciiAnimTimer=0;
function startAsciiAnimation(recording){
 if(!src){say("Сначала загрузите изображение");return}
 if(recording&&(!out.captureStream||typeof MediaRecorder==="undefined")){say("Запись WebM не поддерживается этим браузером");return}
 if(recording&&asciiRecorder){say("Предыдущая запись анимации ещё завершается");return}
 if(asciiAnimRaf)stopAsciiAnimation();
 if(mode!=="script")setMode("script");
 s.algorithm="ascii";$("algorithm").value="ascii";
 asciiAnimBase=Number(s.asciiOffset)||0;asciiAnimGlowBase=Number(s.neoGlowPhase)||0;asciiAnimStart=performance.now();
 let stream=null,recorder=null,recordingFailed=false;
 if(recording){
  try{
   stream=out.captureStream(24);
   const mime=["video/webm;codecs=vp9","video/webm;codecs=vp8","video/webm"].find(type=>MediaRecorder.isTypeSupported(type))||"";
   asciiChunks=[];recorder=new MediaRecorder(stream,mime?{mimeType:mime}:undefined);asciiRecorder=recorder;
   recorder.ondataavailable=e=>{if(e.data&&e.data.size)asciiChunks.push(e.data)};
   recorder.onerror=()=>{recordingFailed=true;say("Ошибка записи ASCII-анимации");stopAsciiAnimation()};
   recorder.onstop=()=>{
    const blob=new Blob(asciiChunks,{type:recorder.mimeType||"video/webm"});
    if(blob.size&&!recordingFailed)download(blob,slug(srcName)+"-script-slayer.webm");
    stream.getTracks().forEach(track=>track.stop());
    if(asciiRecorder===recorder)asciiRecorder=null;asciiChunks=[];$("asciiExportWebm").disabled=false;
    say(recordingFailed?"Ошибка записи ASCII-анимации":blob.size?"Анимация экспортирована в WebM":"Не удалось получить данные ASCII-анимации");
   };
   recorder.start(250);$("asciiExportWebm").disabled=true;
   asciiAnimTimer=setTimeout(()=>stopAsciiAnimation(),4000);
  }catch(error){
   clearTimeout(asciiAnimTimer);asciiAnimTimer=0;
   if(stream)stream.getTracks().forEach(track=>track.stop());
   if(recorder&&recorder.state!=="inactive")try{recorder.stop()}catch(stopError){}
   asciiRecorder=null;asciiChunks=[];asciiAnimRaf=0;
   s.asciiOffset=asciiAnimBase;s.neoGlowPhase=asciiAnimGlowBase;sync();render();
   $("asciiPlay").disabled=false;$("asciiStop").disabled=true;$("asciiExportWebm").disabled=false;
   say("Не удалось начать запись WebM");return;
  }
 }
 $("asciiPlay").disabled=true;$("asciiStop").disabled=false;
 if(!recording)say("Анимация запущена · нажмите «Стоп», чтобы завершить");
 function frame(now){
  if(!asciiAnimRaf)return;
  const phase=(now-asciiAnimStart)/750;
  s.neoGlowPhase=(asciiAnimGlowBase+(now-asciiAnimStart)/35)%100;
  s.asciiOffset=clamp(Math.round(asciiAnimBase+Math.sin(phase*Math.PI*2)*35),-100,100);
  $("asciiOffset").value=s.asciiOffset;$("asciiOffsetV").textContent=s.asciiOffset;$("neoGlowPhase").value=s.neoGlowPhase;$("neoGlowPhaseV").textContent=Math.round(s.neoGlowPhase)+"%";
  animationPreviewActive=true;render();animationPreviewActive=false;asciiAnimRaf=requestAnimationFrame(frame);
 }
 asciiAnimRaf=requestAnimationFrame(frame);
}
function stopAsciiAnimation(){if(asciiAnimRaf)cancelAnimationFrame(asciiAnimRaf);asciiAnimRaf=0;clearTimeout(asciiAnimTimer);asciiAnimTimer=0;s.asciiOffset=asciiAnimBase;s.neoGlowPhase=asciiAnimGlowBase;$("asciiOffset").value=s.asciiOffset;$("asciiOffsetV").textContent=s.asciiOffset;if($("asciiPlay"))$("asciiPlay").disabled=false;if($("asciiStop"))$("asciiStop").disabled=true;if(asciiRecorder&&asciiRecorder.state!=="inactive")asciiRecorder.stop();sync();render()}

function vectorDimensions(){
 const edge=$("vectorDetail")?.value||"1024",maxEdge=edge==="source"?Infinity:Number(edge);
 const ratio=edge==="source"?1:Math.min(1,maxEdge/Math.max(out.width,out.height));
 const w=Math.max(1,Math.round(out.width*ratio)),h=Math.max(1,Math.round(out.height*ratio));
 if(w*h>4500000){say("Слишком большое разрешение для SVG. Выберите 2048 px или меньше.");return null}
 return {w,h,ratio,detail:edge==="source"?"source":String(edge)};
}
function printAttributes(){
 const dpi=clamp(Math.round(Number($("printDpi")?.value)||300),72,1200);$("printDpi").value=String(dpi);
 return {dpi,widthMm:(out.width/dpi*25.4).toFixed(2),heightMm:(out.height/dpi*25.4).toFixed(2)};
}
function exportSvg(blackOnly){
 let tempCanvas=null;
 try{
  if(!src)return false;
  if(original){original=false;render()}
  const dimensions=vectorDimensions();if(!dimensions)return false;
  const {w,h}=dimensions,c=tempCanvas=document.createElement("canvas");c.width=w;c.height=h;
  const q=c.getContext("2d",{willReadFrequently:true});
  if(!q){say("Не удалось создать холст для SVG-экспорта");return false}
  q.drawImage(out,0,0,w,h);
  const d=q.getImageData(0,0,w,h).data,threshold=Number($("vectorThreshold")?.value??145),active=new Map(),paths=new Map();let created=0;
  const finish=run=>{let list=paths.get(run.color);if(!list){list=[];paths.set(run.color,list)}list.push("M"+run.x+" "+run.y+"h"+run.width+"v"+run.height+"H"+run.x+"z")};
  for(let y=0;y<h;y++){
   const current=new Map();let previousColor=null,start=0;
   for(let x=0;x<=w;x++){
    let color=null;if(x<w){const i=(y*w+x)*4;if(d[i+3]>=128){const lum=d[i]*.2126+d[i+1]*.7152+d[i+2]*.0722;if(blackOnly){if(lum<threshold)color="#000000"}else color="#"+[d[i],d[i+1],d[i+2]].map(v=>Math.round(v).toString(16).padStart(2,"0")).join("")}}
    if(color!==previousColor){if(previousColor){const width=x-start,key=previousColor+"|"+start+"|"+width,prior=active.get(key);if(prior)current.set(key,{...prior,height:prior.height+1});else{created++;if(created>450000){say("Слишком много векторных контуров. Уменьшите детализацию SVG.");return false}current.set(key,{x:start,y,width,height:1,color:previousColor})}}previousColor=color;start=x}
   }
   for(const [key,run] of active)if(!current.has(key))finish(run);active.clear();for(const [key,run] of current)active.set(key,run);
  }
  for(const run of active.values())finish(run);
  const print=printAttributes(),bg=blackOnly?"":'<rect width="'+w+'" height="'+h+'" fill="#ffffff"/>',vectorLayers=[...paths.entries()].map(([color,commands])=>'<path fill="'+color+'" d="'+commands.join("")+'"/>').join("");
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+print.widthMm+'mm" height="'+print.heightMm+'mm" viewBox="0 0 '+w+' '+h+'" data-source-width="'+out.width+'" data-source-height="'+out.height+'" data-dpi="'+print.dpi+'">'+bg+vectorLayers+'</svg>';
  download(new Blob([svg],{type:"image/svg+xml;charset=utf-8"}),slug(srcName)+(blackOnly?"-black-vector":"-vector")+".svg");
  say((blackOnly?"Чёрный":"Цветной")+" SVG экспортирован · "+dimensions.detail+" px · "+print.dpi+" DPI");
  return true;
 }catch(error){say("Не удалось экспортировать SVG. Уменьшите детализацию или размер изображения.");return false}
 finally{releaseCanvasBuffer(tempCanvas)}
}
function exportCmykSvg(){
 let tempCanvas=null;
 try{
  if(!src)return false;
  if(original){original=false;render()}
  const dimensions=vectorDimensions();if(!dimensions)return false;
  const {w,h}=dimensions,cell=clamp(Number($("cmykCell")?.value)||8,4,24);
  const estimated=4*Math.ceil(w/cell)*Math.ceil(h/cell)*1.5;if(estimated>450000){say("Слишком много CMYK-точек. Увеличьте размер точки или уменьшите детализацию.");return false}
  const c=tempCanvas=document.createElement("canvas");c.width=w;c.height=h;const q=c.getContext("2d",{willReadFrequently:true});
  if(!q){say("Не удалось создать холст для CMYK-экспорта");return false}
  q.drawImage(out,0,0,w,h);
  const data=q.getImageData(0,0,w,h).data,cx=w/2,cy=h/2,diagonal=Math.ceil(Math.hypot(w,h)/2+cell),print=printAttributes();
  const plates=[{id:"cyan",label:"Cyan Plate",color:"#00a8e0",angle:15,channel:0},{id:"magenta",label:"Magenta Plate",color:"#e6007e",angle:75,channel:1},{id:"yellow",label:"Yellow Plate",color:"#f2d400",angle:0,channel:2},{id:"black",label:"Black Plate",color:"#1d1d1b",angle:45,channel:3}];
  const fmt=n=>Number(n.toFixed(2)).toString(),groups=[];
  for(const plate of plates){
   const rad=plate.angle*Math.PI/180,co=Math.cos(rad),si=Math.sin(rad),dots=[];
   for(let v=-diagonal;v<=diagonal;v+=cell)for(let u=-diagonal;u<=diagonal;u+=cell){
    const px=cx+u*co-v*si,py=cy+u*si+v*co;if(px<0||py<0||px>=w||py>=h)continue;
    const i=(Math.floor(py)*w+Math.floor(px))*4,R=data[i]/255,G=data[i+1]/255,B=data[i+2]/255,K=1-Math.max(R,G,B);
    const cover=plate.channel===0?(1-R-K)/(1-K||1):plate.channel===1?(1-G-K)/(1-K||1):plate.channel===2?(1-B-K)/(1-K||1):K;
    const radius=cell*.5*Math.sqrt(clamp(cover,0,1));if(radius>.25)dots.push('<circle cx="'+fmt(px)+'" cy="'+fmt(py)+'" r="'+fmt(radius)+'"/>');
    if(dots.length>450000){say("Слишком много CMYK-точек. Увеличьте размер точки.");return false}
   }
   groups.push('<g id="plate-'+plate.id+'" inkscape:groupmode="layer" inkscape:label="'+plate.label+'" fill="'+plate.color+'">'+dots.join("")+'</g>');
  }
  const svg='<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="'+print.widthMm+'mm" height="'+print.heightMm+'mm" viewBox="0 0 '+w+' '+h+'" data-source-width="'+out.width+'" data-source-height="'+out.height+'" data-dpi="'+print.dpi+'"><title>TGRMLither CMYK vector separations</title><rect width="'+w+'" height="'+h+'" fill="#ffffff"/>'+groups.join("")+'</svg>';
  download(new Blob([svg],{type:"image/svg+xml;charset=utf-8"}),slug(srcName)+"-CMYK-plates.svg");
  say("CMYK-экспорт готов · 4 подписанные векторные пластины");
  return true;
 }catch(error){say("Не удалось экспортировать CMYK. Увеличьте размер точки или уменьшите изображение.");return false}
 finally{releaseCanvasBuffer(tempCanvas)}
}

let temporalRaf=0,temporalStart=0,temporalBase=null,temporalRecorder=null,temporalChunks=[],temporalTimer=0;
const MAX_EMBROIDERY_STITCHES=60000,MAX_EMBROIDERY_DIM=300,MAX_THREAD_COLORS=12;
function embroideryHex(r,g,b){return "#"+[r,g,b].map(v=>Math.max(0,Math.min(255,Math.round(v))).toString(16).padStart(2,"0")).join("")}
function embroideryMm(n){return (Math.round(n*10)/10).toFixed(1).replace(".",",")}
function embroideryThreadColors(pixels,maxColors){
 const counts=new Map();
 for(const p of pixels){const key=(p[0]<<16)|(p[1]<<8)|p[2];counts.set(key,(counts.get(key)||0)+1)}
 let entries=[...counts.entries()].map(([key,count])=>({c:[(key>>16)&255,(key>>8)&255,key&255],count}));
 if(entries.length<=maxColors)return entries.map(e=>e.c);
 const k=Math.min(maxColors,entries.length);
 entries.sort((a,b)=>lumin(...a.c)-lumin(...b.c));
 const centers=[];for(let i=0;i<k;i++)centers.push([...entries[Math.min(entries.length-1,Math.floor((i+.5)*entries.length/k))].c]);
 for(let iter=0;iter<6;iter++){
  const sums=centers.map(()=>[0,0,0,0]);
  for(const e of entries){
   let best=0,dist=Infinity;
   for(let j=0;j<centers.length;j++){const d=(e.c[0]-centers[j][0])**2+(e.c[1]-centers[j][1])**2+(e.c[2]-centers[j][2])**2;if(d<dist){dist=d;best=j}}
   const s=sums[best];s[0]+=e.c[0]*e.count;s[1]+=e.c[1]*e.count;s[2]+=e.c[2]*e.count;s[3]+=e.count;
  }
  for(let j=0;j<centers.length;j++)if(sums[j][3])centers[j]=[sums[j][0]/sums[j][3],sums[j][1]/sums[j][3],sums[j][2]/sums[j][3]];
 }
 const merged=[];
 for(const c of centers){const r=c.map(Math.round);if(!merged.some(m=>Math.abs(m[0]-r[0])+Math.abs(m[1]-r[1])+Math.abs(m[2]-r[2])<6))merged.push(r)}
 return merged;
}
function embroideryAnalyze(){
 if(!src||!out||out.width<1){say("Сначала загрузите изображение");return null}
 const print=printAttributes(),dpi=print.dpi,stitchMm=clamp(Number($("stitchSize")?.value)||2.5,1,10);
 if($("stitchSize"))$("stitchSize").value=String(stitchMm);
 const sourceWidthMm=out.width/dpi*25.4,sourceHeightMm=out.height/dpi*25.4,cols=Math.round(sourceWidthMm/stitchMm),rows=Math.round(sourceHeightMm/stitchMm);
 if(cols<1||rows<1){say("Слишком маленькое изображение для вышивки");return null}
 if(cols>MAX_EMBROIDERY_DIM||rows>MAX_EMBROIDERY_DIM||cols*rows>MAX_EMBROIDERY_STITCHES){say("Слишком много стежков ("+cols+" × "+rows+"). Увеличьте клетку вышивки, уменьшите DPI или размер изображения.");return null}
 let sample=null;
 try{
  sample=document.createElement("canvas");sample.width=cols;sample.height=rows;
  const ctx=sample.getContext("2d",{willReadFrequently:true});if(!ctx)throw Error("Не удалось создать холст вышивки");
  ctx.imageSmoothingEnabled=false;ctx.clearRect(0,0,cols,rows);ctx.drawImage(out,0,0,cols,rows);
  const data=ctx.getImageData(0,0,cols,rows).data,pixels=[];
  for(let i=0;i<cols*rows;i++)if(data[i*4+3]>=128)pixels.push([data[i*4],data[i*4+1],data[i*4+2]]);
  if(!pixels.length)return {cols,rows,stitchMm,dpi,widthMm:cols*stitchMm,heightMm:rows*stitchMm,stitches:0,removed:0,colors:[],grid:new Int16Array(cols*rows).fill(-1),empty:true};
  const centers=embroideryThreadColors(pixels,MAX_THREAD_COLORS),grid=new Int16Array(cols*rows);
  for(let i=0;i<grid.length;i++){
   const o=i*4;if(data[o+3]<128){grid[i]=-1;continue}
   let best=0,dist=Infinity;
   for(let c=0;c<centers.length;c++){const d=(data[o]-centers[c][0])**2+(data[o+1]-centers[c][1])**2+(data[o+2]-centers[c][2])**2;if(d<dist){dist=d;best=c}}
   grid[i]=best;
  }
  let removed=0;
  if($("embroideryClean")?.checked){
   const next=new Int16Array(grid);
   for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
    const idx=y*cols+x,color=grid[idx];if(color<0)continue;
    let same=0;const neighbors=new Map();
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
     if(!dx&&!dy)continue;const nx=x+dx,ny=y+dy;if(nx<0||nx>=cols||ny<0||ny>=rows)continue;
     const nc=grid[ny*cols+nx];if(nc<0)continue;if(nc===color)same++;neighbors.set(nc,(neighbors.get(nc)||0)+1);
    }
    if(same===0){
     let bestColor=-1,bestCount=0;for(const [c,n] of neighbors)if(n>bestCount){bestCount=n;bestColor=c}
     if(bestColor>=0&&bestColor!==color){next[idx]=bestColor;removed++}
     else if(!neighbors.size){next[idx]=-1;removed++}
    }
   }
   grid.set(next);
  }
  const stats=new Map(),symbols="ABCDEFGHIJKLMNOPQRSTUVWXYZ";let stitches=0;
  for(const c of grid)if(c>=0){stitches++;stats.set(c,(stats.get(c)||0)+1)}
  const used=[...stats.entries()].sort((a,b)=>lumin(...centers[a[0]])-lumin(...centers[b[0]])).map(([index,count],order)=>({rgb:centers[index],hex:embroideryHex(...centers[index]),count,symbol:symbols[order]||"?",index}));
  const remap=new Int16Array(centers.length).fill(-1);used.forEach((entry,newIndex)=>remap[entry.index]=newIndex);
  for(let i=0;i<grid.length;i++)if(grid[i]>=0)grid[i]=remap[grid[i]];
  return {cols,rows,stitchMm,dpi,widthMm:cols*stitchMm,heightMm:rows*stitchMm,stitches,removed,colors:used,grid,empty:false};
 }catch(error){say(error.message||"Не удалось рассчитать вышивку");return null}
 finally{if(sample){sample.width=0;sample.height=0}}
}
function embroideryUpdateReport(analysis){
 const box=$("embroideryReport");if(!box)return;
 if(!analysis){box.textContent="Нажмите «Рассчитать вышивку» — покажем количество стежков, ниток и размер в мм.";box.title="";return}
 if(analysis.empty||!analysis.stitches){box.textContent="Нет непрозрачных стежков: изображение полностью прозрачное.";box.title="";return}
 box.textContent="Схема "+analysis.cols+" × "+analysis.rows+" · "+analysis.stitches+" стежков · ниток: "+analysis.colors.length+" · "+embroideryMm(analysis.widthMm)+" × "+embroideryMm(analysis.heightMm)+" мм"+(analysis.removed?" · убрано одиночных: "+analysis.removed:"");
 box.title=analysis.colors.map(c=>c.symbol+" "+c.hex+" ×"+c.count).join(" · ");
}
let embroideryReportTimer=0;
function scheduleEmbroideryReport(){clearTimeout(embroideryReportTimer);embroideryReportTimer=setTimeout(()=>{if(!src||!out)return;const analysis=embroideryAnalyze();embroideryUpdateReport(analysis)},180)}
async function preparePrintRaster(){if(original){original=false;$("toggleOriginal").textContent="◉ Показать оригинал";renderImmediate()}await waitForProcessingPreview()}
async function canvasToJpegBytes(canvas,quality=.95){
 const scratch=document.createElement("canvas");scratch.width=canvas.width;scratch.height=canvas.height;
 const ctx=scratch.getContext("2d");if(!ctx){scratch.width=0;scratch.height=0;throw Error("Canvas 2D context unavailable")}
 ctx.fillStyle="#ffffff";ctx.fillRect(0,0,scratch.width,scratch.height);ctx.drawImage(canvas,0,0);
 try{
  const blob=await new Promise((resolve,reject)=>scratch.toBlob(b=>b?resolve(b):reject(Error("Не удалось закодировать JPEG")),"image/jpeg",quality));
  return new Uint8Array(await blob.arrayBuffer());
 }finally{scratch.width=0;scratch.height=0}
}
function buildRasterPdf(jpegBytes,{pixelWidth,pixelHeight,pageWidthPt,pageHeightPt}){
 const encoder=new TextEncoder(),chunks=[],offsets=[0];
 const push=part=>chunks.push(part),total=()=>chunks.reduce((sum,part)=>sum+part.length,0);
 const fmt=n=>Number(n.toFixed(3)).toString();
 chunks.push(new Uint8Array([0x25,0x50,0x44,0x46,0x2d,0x31,0x2e,0x34,0x0a,0x25,0xe2,0xe3,0xcf,0xd3,0x0a]));
 const addObject=(number,parts)=>{
  offsets[number]=total();push(encoder.encode(number+" 0 obj\n"));
  for(const part of parts)push(typeof part==="string"?encoder.encode(part):part);
  push(encoder.encode("\nendobj\n"));
 };
 const w=fmt(pageWidthPt),h=fmt(pageHeightPt);
 addObject(1,["<< /Type /Catalog /Pages 2 0 R >>"]);
 addObject(2,["<< /Type /Pages /Kids [3 0 R] /Count 1 >>"]);
 addObject(3,["<< /Type /Page /Parent 2 0 R /MediaBox [0 0 "+w+" "+h+"] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>"]);
 addObject(4,["<< /Type /XObject /Subtype /Image /Width "+pixelWidth+" /Height "+pixelHeight+" /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length "+jpegBytes.length+" >>\nstream\n",jpegBytes,"\nendstream"]);
 const content="q "+w+" 0 0 "+h+" 0 0 cm /Im0 Do Q";
 addObject(5,["<< /Length "+content.length+" >>\nstream\n"+content+"\nendstream"]);
 const xrefOffset=total();let xref="xref\n0 6\n0000000000 65535 f \n";
 for(let i=1;i<=5;i++)xref+=String(offsets[i]).padStart(10,"0")+" 00000 n \n";
 push(encoder.encode(xref+"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n"+xrefOffset+"\n%%EOF\n"));
 return new Blob(chunks,{type:"application/pdf"});
}
async function exportPrintPdf(){
 try{
  if(!src){say("Сначала загрузите изображение");return false}
  const print=printAttributes(),pageWidth=out.width/print.dpi*72,pageHeight=out.height/print.dpi*72;
  if(pageWidth>14400||pageHeight>14400||pageWidth<.5||pageHeight<.5){say("Размер PDF вне допустимых пределов. Измените DPI или размер изображения.");return false}
  const jpeg=await canvasToJpegBytes(out,.95),blob=buildRasterPdf(jpeg,{pixelWidth:out.width,pixelHeight:out.height,pageWidthPt:pageWidth,pageHeightPt:pageHeight});
  download(blob,slug(srcName)+"-print-"+print.dpi+"dpi.pdf");markResultExported();
  say("PDF для печати: "+print.widthMm+" × "+print.heightMm+" мм · "+print.dpi+" DPI");return true;
 }catch(error){say(error?.message||"Не удалось экспортировать PDF");return false}
}
function exportSvgMm(){
 try{
  if(!src){say("Сначала загрузите изображение");return false}
  const print=printAttributes(),href=out.toDataURL("image/png");
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+print.widthMm+'mm" height="'+print.heightMm+'mm" viewBox="0 0 '+out.width+' '+out.height+'" data-dpi="'+print.dpi+'" data-kind="raster-print"><title>TGRMLither print · '+print.dpi+' DPI</title><image width="'+out.width+'" height="'+out.height+'" href="'+href+'"/></svg>';
  download(new Blob([svg],{type:"image/svg+xml;charset=utf-8"}),slug(srcName)+"-print-"+print.dpi+"dpi.svg");markResultExported();
  say("SVG в мм: "+print.widthMm+" × "+print.heightMm+" мм · "+print.dpi+" DPI");return true;
 }catch(error){say("Не удалось экспортировать SVG в мм");return false}
}
function embroiderySvgMarkup(analysis){
 const {cols,rows,stitchMm,grid,colors,dpi,stitches}=analysis,rects=[],texts=[];
 for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
  const ci=grid[y*cols+x];if(ci<0)continue;
  const color=colors[ci],lum=.2126*color.rgb[0]+.7152*color.rgb[1]+.0722*color.rgb[2],fg=lum>150?"#111111":"#ffffff";
  rects.push('<rect x="'+x+'" y="'+y+'" width="1" height="1" fill="'+color.hex+'"/>');
  texts.push('<text x="'+(x+.5)+'" y="'+(y+.63)+'" font-size="0.62" text-anchor="middle" fill="'+fg+'">'+color.symbol+'</text>');
 }
 const legend=colors.map(c=>c.symbol+" "+c.hex+" ×"+c.count).join(" | "),wmm=Number((cols*stitchMm).toFixed(2)),hmm=Number((rows*stitchMm).toFixed(2));
 return '<svg xmlns="http://www.w3.org/2000/svg" width="'+wmm+'mm" height="'+hmm+'mm" viewBox="0 0 '+cols+' '+rows+'" data-stitch-mm="'+stitchMm+'" data-dpi="'+dpi+'" data-stitches="'+stitches+'" data-colors="'+colors.length+'"><title>TGRMLither embroidery pattern</title><desc>'+legend+'</desc><rect width="'+cols+'" height="'+rows+'" fill="#ffffff"/><g stroke="#000000" stroke-opacity="0.16" stroke-width="0.03">'+rects.join("")+'</g><g font-family="monospace" font-weight="700">'+texts.join("")+'</g></svg>';
}
async function exportEmbroiderySvg(){
 await preparePrintRaster();
 const analysis=embroideryAnalyze();embroideryUpdateReport(analysis);if(!analysis||!analysis.stitches)return false;
 try{
  download(new Blob([embroiderySvgMarkup(analysis)],{type:"image/svg+xml;charset=utf-8"}),slug(srcName)+"-embroidery-"+String(analysis.stitchMm).replace(".","_")+"mm.svg");
  markResultExported();say("Схема вышивки SVG: "+analysis.cols+" × "+analysis.rows+" · ниток: "+analysis.colors.length);return true;
 }catch(error){say("Не удалось экспортировать схему вышивки SVG");return false}
}
async function exportEmbroideryPdf(){
 await preparePrintRaster();
 const analysis=embroideryAnalyze();embroideryUpdateReport(analysis);if(!analysis||!analysis.stitches)return false;
 let canvas=null;
 try{
  const cellPx=clamp(Math.floor(Math.sqrt(12000000/Math.max(1,analysis.cols*analysis.rows))),8,36);
  canvas=document.createElement("canvas");canvas.width=analysis.cols*cellPx;canvas.height=analysis.rows*cellPx;
  const ctx=canvas.getContext("2d");if(!ctx)throw Error("Не удалось создать холст схемы");
  ctx.fillStyle="#ffffff";ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.textAlign="center";ctx.textBaseline="middle";ctx.font="700 "+Math.max(7,Math.round(cellPx*.62))+"px monospace";
  for(let y=0;y<analysis.rows;y++)for(let x=0;x<analysis.cols;x++){
   const ci=analysis.grid[y*analysis.cols+x];if(ci<0)continue;
   const color=analysis.colors[ci],px=x*cellPx,py=y*cellPx,lum=.2126*color.rgb[0]+.7152*color.rgb[1]+.0722*color.rgb[2];
   ctx.fillStyle=color.hex;ctx.fillRect(px,py,cellPx,cellPx);
   ctx.strokeStyle="rgba(0,0,0,.16)";ctx.lineWidth=1;ctx.strokeRect(px+.5,py+.5,cellPx-1,cellPx-1);
   ctx.fillStyle=lum>150?"#111111":"#ffffff";ctx.fillText(color.symbol,px+cellPx/2,py+cellPx/2+1);
  }
  const jpeg=await canvasToJpegBytes(canvas,.92);
  canvas.width=0;canvas.height=0;canvas=null;
  const pageWidth=analysis.cols*analysis.stitchMm/25.4*72,pageHeight=analysis.rows*analysis.stitchMm/25.4*72;
  if(pageWidth>14400||pageHeight>14400){say("Размер схемы вышивки слишком велик для PDF. Увеличьте клетку или уменьшите DPI.");return false}
  const blob=buildRasterPdf(jpeg,{pixelWidth:Math.round(analysis.cols*cellPx),pixelHeight:Math.round(analysis.rows*cellPx),pageWidthPt:pageWidth,pageHeightPt:pageHeight});
  download(blob,slug(srcName)+"-embroidery-"+String(analysis.stitchMm).replace(".","_")+"mm.pdf");markResultExported();
  say("Схема вышивки PDF: "+analysis.cols+" × "+analysis.rows+" · ниток: "+analysis.colors.length);return true;
 }catch(error){say(error?.message||"Не удалось экспортировать схему вышивки PDF");return false}
 finally{if(canvas){canvas.width=0;canvas.height=0}}
}
function startTemporal(recording){
 if(!src){say("Сначала откройте изображение");return}
 if(recording&&(!out.captureStream||typeof MediaRecorder==="undefined")){say("Запись WebM не поддерживается этим браузером");return}
 if(recording&&temporalRecorder){say("Предыдущая запись Motion ещё завершается");return}if(temporalRecorder&&temporalRecorder.state!=="inactive"){say("Запись Motion уже выполняется");return}
 if(temporalRaf)stopTemporal();
 temporalBase={threshold:s.threshold,brightness:s.brightness,asciiOffset:s.asciiOffset,mode};temporalStart=performance.now();
 let stream=null;
 if(recording){
  try{
   stream=out.captureStream(24);
   const mime=MediaRecorder.isTypeSupported("video/webm;codecs=vp9")?"video/webm;codecs=vp9":MediaRecorder.isTypeSupported("video/webm")?"video/webm":"";
   temporalChunks=[];temporalRecorder=new MediaRecorder(stream,mime?{mimeType:mime}:undefined);
   const recorder=temporalRecorder;let recordingFailed=false;
   recorder.ondataavailable=e=>{if(e.data&&e.data.size)temporalChunks.push(e.data)};
   recorder.onstop=()=>{const blob=new Blob(temporalChunks,{type:recorder.mimeType||"video/webm"});if(blob.size&&!recordingFailed)download(blob,slug(srcName)+"-motion.webm");stream.getTracks().forEach(t=>t.stop());if(temporalRecorder===recorder)temporalRecorder=null;temporalChunks=[];say(recordingFailed?"Ошибка записи Motion":blob.size?"Motion экспортирован в WebM":"Запись Motion не содержит данных")};
   recorder.onerror=()=>{recordingFailed=true;say("Ошибка записи Motion");stopTemporal()};
   recorder.start();temporalTimer=setTimeout(stopTemporal,6000);
  }catch(error){clearTimeout(temporalTimer);temporalTimer=0;if(stream)stream.getTracks().forEach(t=>t.stop());if(temporalRecorder&&temporalRecorder.state!=="inactive")try{temporalRecorder.stop()}catch(stopError){}temporalRecorder=null;temporalChunks=[];temporalBase=null;say("Не удалось запустить запись Motion");return}
 }
 function frame(now){
  if(!temporalRaf)return;
  const phase=(now-temporalStart)/1700,wave=Math.sin(phase*Math.PI*2);
  if(mode==="script"){s.asciiOffset=clamp(Math.round(temporalBase.asciiOffset+wave*35),-100,100);$("asciiOffset").value=s.asciiOffset;$("asciiOffsetV").textContent=s.asciiOffset}
  else{s.threshold=clamp(Math.round(temporalBase.threshold+wave*20),-64,64);s.brightness=clamp(Math.round(temporalBase.brightness+wave*10),-80,80);$("threshold").value=s.threshold;$("thresholdV").textContent=s.threshold;$("brightness").value=s.brightness}
  animationPreviewActive=true;render();animationPreviewActive=false;temporalRaf=requestAnimationFrame(frame);
 }
 temporalRaf=requestAnimationFrame(frame);$("temporalPlay").disabled=true;$("temporalStop").disabled=false;say(recording?"Запись Motion · 6 секунд":"Motion запущен");
}
function stopTemporal(){if(temporalRaf)cancelAnimationFrame(temporalRaf);temporalRaf=0;clearTimeout(temporalTimer);temporalTimer=0;if(temporalBase){s.threshold=temporalBase.threshold;s.brightness=temporalBase.brightness;s.asciiOffset=temporalBase.asciiOffset;temporalBase=null;sync();render()}$("temporalPlay").disabled=false;$("temporalStop").disabled=true;if(temporalRecorder&&temporalRecorder.state!=="inactive")temporalRecorder.stop()}
let videoObjectURL="",videoRaf=0,videoRecorder=null,videoChunks=[],videoExportStream=null,videoAudioStream=null,videoExportInterrupted=false,videoExportStarting=false,videoExportGeneration=0,videoFrameCanvas=null,videoFrameContext=null,videoLastRenderAt=0,videoSourceFile=null;
let videoGifExporting=false,videoGifCancelRequested=false,videoOfflineExporting=false,videoOfflineCancelRequested=false;
const VIDEO_GIF_FPS=8,VIDEO_GIF_MAX_FRAMES=80,VIDEO_GIF_MAX_SECONDS=10,VIDEO_GIF_MAX_PIXELS=160000000,VIDEO_GIF_MAX_BYTES=64*1024*1024;
function releaseVideoFrameBuffers({includeOutput=false}={}){
 videoFrameRevision++;videoFrameQueued=false;
 if(videoFrameCanvas){videoFrameCanvas.width=1;videoFrameCanvas.height=1}
 const output=$("videoOutput");
 if(includeOutput&&output&&(!videoRecorder||videoRecorder.state==="inactive")){output.width=1;output.height=1}
}
function releaseVideoSource(){
 const video=$("videoSource");
 if(video){
  video.pause();video.onloadedmetadata=null;video.onerror=null;
  video.removeAttribute("src");video.load();
 }
 if(videoObjectURL){URL.revokeObjectURL(videoObjectURL);videoObjectURL=""}
 videoSourceFile=null;if($("videoExportOffline"))$("videoExportOffline").disabled=true;
 releaseVideoFrameBuffers({includeOutput:true});
}
function formatTime(seconds){if(!Number.isFinite(seconds)||seconds<0)seconds=0;const mm=Math.floor(seconds/60),ss=seconds%60;return String(mm).padStart(2,"0")+":"+ss.toFixed(1).padStart(4,"0")}
function animationHasContent(){return !!animationClip&&Object.values(animationClip.tracks||{}).some(track=>track.keyframes.length||track.oscillator)}
function videoAnimationTimeMs(video){
 const duration=Math.max(1,Number(animationClip?.durationMs)||5000),raw=Math.max(0,(Number(video?.currentTime)||0)*1000);
 return animationClip?.loop?raw%duration:Math.min(raw,duration);
}
function videoAnimationCfg(base,video){
 const source=base||s;
 return animationHasContent()?AnimationEngine.evaluate(source,animationClip,videoAnimationTimeMs(video)):cloneSettings(source);
}
async function renderVideoFrame(){
 const video=$("videoSource"),canvas=$("videoOutput");
 if(!video||!canvas||video.readyState<2||!video.videoWidth||!video.videoHeight)return false;
 const budget=2400000,scale=Math.min(1,Math.sqrt(budget/(video.videoWidth*video.videoHeight)));
 const width=Math.max(1,Math.round(video.videoWidth*scale)),height=Math.max(1,Math.round(video.videoHeight*scale));
 if(!videoFrameCanvas){videoFrameCanvas=document.createElement("canvas");videoFrameContext=videoFrameCanvas.getContext("2d",{willReadFrequently:true})}
 if(!videoFrameContext)return false;
 if(videoFrameCanvas.width!==width)videoFrameCanvas.width=width;
 if(videoFrameCanvas.height!==height)videoFrameCanvas.height=height;
 videoFrameContext.drawImage(video,0,0,width,height);
 if(mode==="video"&&animationScrubBase)animationScrubBase=cloneSettings(s);
 const cfg=cloneSettings(mode==="video"?videoAnimationCfg(animationScrubBase||s,video):s);
 if(processingWorker&&shouldUseProcessingWorker(videoFrameCanvas)){
  document.body.dataset.videoProcessingEngine="worker-pending";
  if(videoWorkerBusy){videoFrameQueued=true;return false}
  videoWorkerBusy=true;const revision=++videoFrameRevision;
  try{
   const bitmap=await createWorkerBitmap(videoFrameCanvas);
   const result=await workerRequest({type:"process",kind:"video",bitmap,cfg,paletteColors:paletteColorsFor(cfg)},[bitmap]);
   if(revision!==videoFrameRevision||mode!=="video"){closeImageBitmap(result.bitmap);return false}
   drawRenderedImageToCanvas(canvas,result.bitmap,result);
   document.body.dataset.videoProcessingEngine="worker";
  }catch(error){
   if(processingWorker)disableProcessingWorker(error);
   if(revision!==videoFrameRevision||mode!=="video")return false;
   const fallback=renderProcessingCanvas(videoFrameCanvas,cfg,"video");
   try{drawRenderedImageToCanvas(canvas,fallback,fallback)}
   finally{releaseCanvasBuffer(fallback)}
   document.body.dataset.videoProcessingEngine="main";
  }finally{
   videoWorkerBusy=false;
   if(videoFrameQueued&&mode==="video"){
    videoFrameQueued=false;
    requestAnimationFrame(()=>renderVideoFrame());
   }
  }
 }else{
  document.body.dataset.videoProcessingEngine="main";
  const revision=++videoFrameRevision;
  const result=renderProcessingCanvas(videoFrameCanvas,cfg,"video");
  try{
   if(revision!==videoFrameRevision)return false;
   drawRenderedImageToCanvas(canvas,result,result);
  }finally{releaseCanvasBuffer(result)}
 }
 canvas.style.imageRendering=["floyd","atkinson","bayer2","bayer4","bayer8","pixel"].includes(cfg.algorithm)?"pixelated":"auto";
 $("videoTimeLabel").textContent=formatTime(video.currentTime);$("videoTimeline").value=String(video.currentTime);
 if(mode==="video"&&$("animationScrub")&&animationClip){
  animationCurrentMs=videoAnimationTimeMs(video);
  $("animationScrub").value=String(animationCurrentMs);$("animationTimeLabel").textContent=animationFormatTime(animationCurrentMs);
 }
 videoLastRenderAt=performance.now();
 return true;
}
function seekVideoToTime(video,time){
 return new Promise((resolve,reject)=>{
  const duration=Number(video.duration)||0,target=Math.max(0,duration>0?Math.min(time,Math.max(0,duration-.001)):time);
  if(Math.abs(video.currentTime-target)<.004&&video.readyState>=2){resolve();return}
  let done=false;
  const cleanup=()=>{video.removeEventListener("seeked",finish);video.removeEventListener("error",fail);clearTimeout(timer)};
  const finish=()=>{if(done)return;done=true;cleanup();resolve()};
  const fail=()=>{if(done)return;done=true;cleanup();reject(Error("Не удалось перемотать видео"))};
  const timer=setTimeout(finish,2000);
  video.addEventListener("seeked",finish,{once:true});video.addEventListener("error",fail,{once:true});
  try{video.currentTime=target}catch(error){fail()}
 });
}
async function renderVideoFrameForGif(){
 for(let attempt=0;attempt<4;attempt++){
  for(let wait=0;wait<60&&videoWorkerBusy;wait++)await new Promise(resolve=>setTimeout(resolve,15));
  const ok=await renderVideoFrame();
  if(ok)return true;
  await new Promise(resolve=>setTimeout(resolve,20));
 }
 return false;
}
async function exportProcessedVideoGif(){
 const video=$("videoSource"),canvas=$("videoOutput");
 if(!video.src||!video.videoWidth||!video.duration){say("Сначала загрузите видео");return}
 if(videoGifExporting){videoGifCancelRequested=true;$("videoGif").textContent="Остановка…";$("videoGif").disabled=true;return}
 if(videoOfflineExporting){say("Сначала завершите offline-экспорт видео");return}
 if(videoExportStarting||(videoRecorder&&videoRecorder.state!=="inactive")){say("Сначала завершите запись WebM");return}
 if(!window.TGRMGifEncoder||typeof TGRMGifEncoder.create!=="function"){say("GIF-кодировщик не загружен");return}
 if(mode!=="video"||!canvas||canvas.width<2||canvas.height<2){say("Дождитесь готовности кадра видео");return}
 if(animationPlaying)animationStopPlayback(true);
 video.pause();if(videoRaf)cancelAnimationFrame(videoRaf);videoRaf=0;
 const duration=Number(video.duration)||0;
 let startTime=clamp(Number(video.currentTime)||0,0,Math.max(0,duration-.05));
 if(startTime>=duration-.25)startTime=0;
 const endTime=Math.min(duration,startTime+VIDEO_GIF_MAX_SECONDS),span=endTime-startTime;
 if(span<.15){say("Клип слишком короткий для GIF");return}
 let frames=Math.min(VIDEO_GIF_MAX_FRAMES,Math.ceil(span*VIDEO_GIF_FPS));
 frames=Math.min(frames,Math.floor(VIDEO_GIF_MAX_PIXELS/Math.max(1,canvas.width*canvas.height)));
 if(frames<2){say("Кадр видео слишком большой для GIF");return}
 const delayMs=1000/VIDEO_GIF_FPS;
 videoGifExporting=true;videoGifCancelRequested=false;
 $("videoPlay").disabled=true;$("videoExport").disabled=true;$("videoTimeline").disabled=true;if($("videoOpen"))$("videoOpen").disabled=true;
 $("videoGif").disabled=false;$("videoGif").textContent="■ Отменить GIF";$("videoGif").classList.add("recording");
 let writer=null,completed=0;
 try{
  for(let index=0;index<frames;index++){
   if(videoGifCancelRequested)break;
   if(mode!=="video"){videoGifCancelRequested=true;break}
   const target=startTime+span*(index/frames);
   await seekVideoToTime(video,target);
   if(!await renderVideoFrameForGif())throw Error("Не удалось обработать кадр видео для GIF");
   if(!writer)writer=TGRMGifEncoder.create({width:canvas.width,height:canvas.height,loop:true,delayMs,maxColors:256,maxBytes:VIDEO_GIF_MAX_BYTES});
   if(canvas.width!==writer.width||canvas.height!==writer.height)throw Error("Размер кадра видео изменился во время GIF-экспорта");
   const context=canvas.getContext("2d",{willReadFrequently:true});if(!context)throw Error("Не удалось прочитать кадр видео для GIF");
   writer.addFrame(context.getImageData(0,0,canvas.width,canvas.height),{delayMs});
   completed++;
   $("videoGif").textContent="■ GIF · "+completed+"/"+frames;
   if(index%2===1)await new Promise(resolve=>setTimeout(resolve,0));
  }
  if(mode!=="video"){say("Экспорт GIF прерван");return}
  if(!writer||!completed)throw Error("Экспорт GIF отменён до создания первого кадра");
  const bytes=writer.finish(),blob=new Blob([bytes],{type:"image/gif"});
  if(!blob.size)throw Error("GIF-файл пуст");
  download(blob,slug(videoName())+"-TGRMLither.gif");
  say((videoGifCancelRequested?"Частичный GIF видео":"GIF видео")+" сохранён · "+completed+" кадров · "+formatFileSize(blob.size));
 }catch(error){say(error?.message||"Не удалось экспортировать GIF видео")}
 finally{
  videoGifExporting=false;videoGifCancelRequested=false;
  if(mode==="video"&&video.src){try{await seekVideoToTime(video,startTime);await renderVideoFrame()}catch(error){}}
  $("videoGif").classList.remove("recording");$("videoGif").textContent="↓ GIF";$("videoGif").disabled=!$("videoSource").src;
  $("videoPlay").disabled=false;$("videoExport").disabled=!$("videoSource").src;$("videoTimeline").disabled=false;if($("videoOpen"))$("videoOpen").disabled=false;
 }
}
function drawRenderedImageToCanvas(canvas,image,metadata){
 try{
  const width=Number(metadata?.width||image.width),height=Number(metadata?.height||image.height);
  const resized=canvas.width!==width||canvas.height!==height;
  if(canvas.width!==width)canvas.width=width;
  if(canvas.height!==height)canvas.height=height;
  const context=canvas.getContext("2d");
  if(!context)throw new Error("Canvas 2D context unavailable");
  if(!resized)context.clearRect(0,0,width,height);
  context.drawImage(image,0,0);
 }finally{closeImageBitmap(image)}
}
async function decodeVideoAudioForOfflineExport(file){
 if(!file||typeof OfflineAudioContext==="undefined"||Number(file.size)>512*1024*1024)return null;
 try{
  const buffer=await file.arrayBuffer(),ctx=new OfflineAudioContext(1,1,48000),audio=await ctx.decodeAudioData(buffer);
  if(!audio||!audio.length||!audio.numberOfChannels)return null;
  return {buffer:audio,sampleRate:audio.sampleRate,channels:Math.min(2,Math.max(1,audio.numberOfChannels))};
 }catch(error){return null}
}
async function pickOfflineAudioPlan(plan,audio,width,height,fps){
 if(!audio||typeof AudioEncoder==="undefined"||typeof AudioData==="undefined")return {plan,audioPlan:null};
 const channels=audio.channels,sampleRate=audio.sampleRate;
 const supports=async codec=>{try{const check=await AudioEncoder.isConfigSupported({codec,sampleRate,numberOfChannels:channels,bitrate:128000});return !!(check&&check.supported)}catch(error){return false}};
 const aac=await supports("mp4a.40.2"),opus=await supports("opus");
 if(plan.container==="mp4"){
  if(aac)return {plan,audioPlan:{codec:"mp4a.40.2",muxCodec:"aac",sampleRate,channels}};
  if(opus){
   const webmPlan=await pickOfflineVideoPlan(width,height,fps,{containers:["webm"]});
   if(webmPlan)return {plan:webmPlan,audioPlan:{codec:"opus",muxCodec:"A_OPUS",sampleRate,channels}};
  }
 }else if(opus)return {plan,audioPlan:{codec:"opus",muxCodec:"A_OPUS",sampleRate,channels}};
 return {plan,audioPlan:null};
}
async function encodeOfflineAudioChunks(audio,audioPlan,durationSec,shouldCancel){
 const buffer=audio.buffer,sampleRate=audio.sampleRate,channels=audio.channels;
 const maxFrames=Math.min(buffer.length,Math.max(1,Math.ceil(durationSec*sampleRate)));
 const channelData=[];for(let ch=0;ch<channels;ch++)channelData.push(buffer.getChannelData(Math.min(ch,buffer.numberOfChannels-1)));
 const chunks=[];let encoderError=null;
 const encoder=new AudioEncoder({output:(chunk,meta)=>{chunks.push({chunk,meta})},error:error=>{encoderError=error}});
 try{
  encoder.configure({codec:audioPlan.codec,sampleRate,numberOfChannels:channels,bitrate:128000});
  const chunkFrames=audioPlan.muxCodec==="aac"?1024:960;
  for(let offset=0,index=0;offset<maxFrames;offset+=chunkFrames,index++){
   if(encoderError)throw encoderError;
   if(shouldCancel?.())throw Error("Экспорт отменён");
   const count=Math.min(chunkFrames,maxFrames-offset),data=new Float32Array(count*channels);
   for(let i=0;i<count;i++)for(let ch=0;ch<channels;ch++)data[i*channels+ch]=channelData[ch][offset+i]||0;
   const frame=new AudioData({format:"f32",sampleRate,numberOfFrames:count,numberOfChannels:channels,timestamp:Math.round(offset/sampleRate*1e6),data});
   try{encoder.encode(frame)}finally{frame.close()}
   if(encoder.encodeQueueSize>16)await new Promise(resolve=>setTimeout(resolve,2));
   else if(index%24===23)await new Promise(resolve=>setTimeout(resolve,0));
  }
  await encoder.flush();if(encoderError)throw encoderError;
  return chunks;
 }finally{if(encoder.state!=="closed"){try{encoder.close()}catch(error){}}}
}
async function exportProcessedVideoOffline(){
 const video=$("videoSource"),canvas=$("videoOutput");
 if(!video.src||!video.videoWidth||!video.duration){say("Сначала загрузите видео");return}
 if(videoOfflineExporting){videoOfflineCancelRequested=true;$("videoExportOffline").textContent="Остановка…";$("videoExportOffline").disabled=true;return}
 if(videoExportStarting||(videoRecorder&&videoRecorder.state!=="inactive")){say("Сначала завершите запись WebM");return}
 if(videoGifExporting){say("Сначала завершите экспорт GIF");return}
 if(mode!=="video"||!canvas||canvas.width<2||canvas.height<2){say("Дождитесь готовности кадра видео");return}
 if(typeof VideoEncoder!=="function"||typeof VideoFrame!=="function"){say("WebCodecs VideoEncoder недоступен в этом браузере — используйте кнопку WebM");return}
 const fps=clamp(Math.round(Number($("videoExportFps")?.value)||30),1,60);
 const duration=Number(video.duration)||0;if(!(duration>0)){say("Длительность видео ещё не определена");return}
 const frames=Math.min(1800,Math.max(1,Math.ceil(duration*fps)));
 if(frames<2){say("Видео слишком короткое для экспорта");return}
 const basePlan=await pickOfflineVideoPlan(canvas.width,canvas.height,fps);
 if(!basePlan){say("WebCodecs не поддерживает доступные кодеки — используйте кнопку WebM");return}
 if(animationPlaying)animationStopPlayback(true);
 const startTime=clamp(Number(video.currentTime)||0,0,duration);
 video.pause();if(videoRaf)cancelAnimationFrame(videoRaf);videoRaf=0;
 videoOfflineExporting=true;videoOfflineCancelRequested=false;
 for(const id of ["videoPlay","videoExport","videoGif","videoTimeline","videoOpen"]){const el=$(id);if(el)el.disabled=true}
 $("videoExportOffline").disabled=false;$("videoExportOffline").textContent="■ Offline · 0/"+frames;$("videoExportOffline").classList.add("recording");
 let encoder=null,muxer=null,target=null,frameSurface=null,completed=0,failedText="",finalStatus="";
 try{
  let audio=null;try{audio=await decodeVideoAudioForOfflineExport(videoSourceFile)}catch(error){audio=null}
  if(videoOfflineCancelRequested)throw Error("Экспорт отменён до создания первого кадра");
  const resolved=await pickOfflineAudioPlan(basePlan,audio,canvas.width,canvas.height,fps);
  const plan=resolved.plan;let audioPlan=resolved.audioPlan,audioChunks=[];
  if(audioPlan){
   try{audioChunks=await encodeOfflineAudioChunks(audio,audioPlan,duration,()=>videoOfflineCancelRequested);if(!audioChunks.length)audioPlan=null}
   catch(error){audioPlan=null;audioChunks=[]}
  }
  if(videoOfflineCancelRequested)throw Error("Экспорт отменён до создания первого кадра");
  if(plan.width!==canvas.width||plan.height!==canvas.height){frameSurface=document.createElement("canvas");frameSurface.width=plan.width;frameSurface.height=plan.height}
  if(plan.container==="mp4"){
   target=new Mp4Muxer.ArrayBufferTarget();
   const options={target,video:{codec:plan.muxCodec,width:plan.width,height:plan.height,frameRate:fps},fastStart:"in-memory",firstTimestampBehavior:"offset"};
   if(audioPlan)options.audio={codec:audioPlan.muxCodec,numberOfChannels:audioPlan.channels,sampleRate:audioPlan.sampleRate};
   muxer=new Mp4Muxer.Muxer(options);
  }else{
   target=new WebMMuxer.ArrayBufferTarget();
   const options={target,video:{codec:plan.muxCodec,width:plan.width,height:plan.height,frameRate:fps},firstTimestampBehavior:"offset"};
   if(audioPlan)options.audio={codec:audioPlan.muxCodec,numberOfChannels:audioPlan.channels,sampleRate:audioPlan.sampleRate};
   muxer=new WebMMuxer.Muxer(options);
  }
  let encoderError=null,outputBytes=0,sizeExceeded=false,audioAdded=false;
  encoder=new VideoEncoder({
   output:(chunk,meta)=>{outputBytes+=chunk.byteLength||0;if(outputBytes>ANIMATION_VIDEO_MAX_BYTES){sizeExceeded=true;videoOfflineCancelRequested=true;return}try{muxer.addVideoChunk(chunk,meta)}catch(error){encoderError=error}},
   error:error=>{encoderError=error}
  });
  encoder.configure(plan.config);
  if(audioPlan){for(const item of audioChunks)muxer.addAudioChunk(item.chunk,item.meta);audioAdded=true}
  const frameDurationUs=Math.round(1e6/fps),keyInterval=Math.max(1,Math.round(fps*2));
  for(let index=0;index<frames;index++){
   if(videoOfflineCancelRequested)break;
   if(mode!=="video"){videoOfflineCancelRequested=true;break}
   const targetTime=Math.min(duration-.001,index/fps);
   await seekVideoToTime(video,targetTime);
   if(!await renderVideoFrameForGif())throw Error("Не удалось обработать кадр видео");
   if(encoderError)throw encoderError;
   let surface=canvas;
   if(frameSurface){const ctx=frameSurface.getContext("2d");if(!ctx)throw Error("Не удалось создать поверхность кадра");ctx.clearRect(0,0,plan.width,plan.height);ctx.drawImage(canvas,0,0,plan.width,plan.height);surface=frameSurface}
   const frame=new VideoFrame(surface,{timestamp:Math.round(index*frameDurationUs),duration:frameDurationUs});
   try{encoder.encode(frame,{keyFrame:index===0||index%keyInterval===0})}finally{frame.close()}
   completed++;$("videoExportOffline").textContent="■ Offline · "+completed+"/"+frames;
   if(index%3===2)await new Promise(resolve=>setTimeout(resolve,0));
   while(encoder.encodeQueueSize>6&&!videoOfflineCancelRequested&&!encoderError)await new Promise(resolve=>setTimeout(resolve,4));
  }
  await encoder.flush();if(encoderError)throw encoderError;
  if(sizeExceeded)throw Error("Видео превысило лимит 128 МБ");
  if(mode!=="video"){say("Offline-экспорт видео прерван");return}
  if(!completed)throw Error("Экспорт отменён до создания первого кадра");
  if(encoder.state!=="closed")encoder.close();
  muxer.finalize();
  const buffer=target.buffer;if(!buffer||buffer.byteLength<32)throw Error("Видеофайл пуст");
  const blob=new Blob([buffer],{type:plan.mime});
  download(blob,slug(videoName())+"-TGRMLither."+plan.ext);
  finalStatus=(videoOfflineCancelRequested?"Частичное видео · ":"Готово · ")+plan.label+" · "+completed+" кадров · "+(audioAdded?"со звуком":"без звука")+" · "+formatFileSize(blob.size);
 }catch(error){failedText=error?.message||"Не удалось экспортировать видео"}
 finally{
  if(encoder){try{if(encoder.state!=="closed")encoder.close()}catch(error){}}
  if(frameSurface){frameSurface.width=0;frameSurface.height=0}
  videoOfflineExporting=false;videoOfflineCancelRequested=false;
  if(mode==="video"&&video.src){try{await seekVideoToTime(video,startTime);await renderVideoFrame()}catch(error){}}
  $("videoExportOffline").classList.remove("recording");$("videoExportOffline").textContent="↓ MP4/WebM";$("videoExportOffline").disabled=!$("videoSource").src;
  $("videoPlay").disabled=false;$("videoExport").disabled=!$("videoSource").src;$("videoGif").disabled=!$("videoSource").src;$("videoTimeline").disabled=false;if($("videoOpen"))$("videoOpen").disabled=false;
  if(finalStatus||failedText)say(finalStatus||failedText);
 }
}
function videoLoop(now){if(mode!=="video")return;const timestamp=Number.isFinite(now)?now:performance.now();if(timestamp-videoLastRenderAt>=1000/24)renderVideoFrame();if(!$("videoSource").paused&&!$("videoSource").ended)videoRaf=requestAnimationFrame(videoLoop);else videoRaf=0}
function loadVideo(file){
 if(videoExportStarting||(videoRecorder&&videoRecorder.state!=="inactive"))stopVideoExport(true);
 if(videoGifExporting)videoGifCancelRequested=true;
 if(videoOfflineExporting)videoOfflineCancelRequested=true;
 if(animationPlaying)animationStopPlayback(true);
 $("videoGif").disabled=true;$("videoExportOffline").disabled=true;
 if(!file||!file.type.startsWith("video/")){say("Выберите видеофайл");return}
 releaseVideoSource();
 videoSourceFile=file;
 const video=$("videoSource");videoObjectURL=URL.createObjectURL(file);
 $("videoEmpty").style.display="none";$("videoFilename").textContent=file.name;
 video.src=videoObjectURL;
 video.onloadedmetadata=()=>{
  $("videoTimeline").max=String(video.duration||0);$("videoTimeline").value="0";
  $("videoDurationLabel").textContent=formatTime(video.duration);$("videoPlay").disabled=false;$("videoExport").disabled=false;$("videoExportOffline").disabled=false;$("videoGif").disabled=false;
  if(mode==="video"){animationScrubBase=cloneSettings(s);animationCurrentMs=0;animationRefreshUI()}
  renderVideoFrame();say("Видео загружено · "+Math.round(video.videoWidth)+" × "+Math.round(video.videoHeight));
 };
 video.onerror=()=>say("Не удалось открыть видео. Попробуйте MP4 или WebM.");
 video.load();
}
function releasePageResources(){
 try{stopLiveCamera({saveRecording:false})}catch(error){}
 if(videoRaf)cancelAnimationFrame(videoRaf);videoRaf=0;
 if(asciiAnimRaf)cancelAnimationFrame(asciiAnimRaf);asciiAnimRaf=0;
 if(temporalRaf)cancelAnimationFrame(temporalRaf);temporalRaf=0;
 clearTimeout(asciiAnimTimer);clearTimeout(temporalTimer);
 if(videoGifExporting)videoGifCancelRequested=true;
 if(videoOfflineExporting)videoOfflineCancelRequested=true;
 try{$("videoSource").pause()}catch(error){}
 for(const stream of [videoExportStream,videoAudioStream])for(const track of stream?.getTracks?.()||[])try{track.stop()}catch(error){}
 if(videoRecorder&&videoRecorder.state!=="inactive"){
  videoRecorder.onstop=null;videoRecorder.ondataavailable=null;
  try{videoRecorder.stop()}catch(error){}
 }
 if(asciiRecorder&&asciiRecorder.state!=="inactive")try{asciiRecorder.stop()}catch(error){}
 if(temporalRecorder&&temporalRecorder.state!=="inactive")try{temporalRecorder.stop()}catch(error){}
 releaseVideoSource();clearMainBaseCache();revokeBatchDownloadUrls();releaseTransientDownloadUrls();
 batchResultsData=[];batchResultsBytes=0;resourceMetrics.batchResultBytes=0;
 const previous=src;src=null;if(previous)releaseCanvasBuffer(previous,{source:true});
 try{out.width=1;out.height=1;$("beforeOutput").width=1;$("beforeOutput").height=1}catch(error){}
 if(processingWorker){try{processingWorker.terminate()}catch(error){}processingWorker=null}
 for(const pending of processingWorkerPending.values()){clearTimeout(pending.timer);try{pending.reject(new Error("Страница закрывается"))}catch(error){}}
 processingWorkerPending.clear();processingSourceId=0;processingSourceReadyId=0;processingSourcePending=false;processingSourceCanvasCopy=null;
 mergeWorkerResourceMetrics({sourceCount:0,sourcePixels:0});
}
window.addEventListener("pagehide",event=>{if(!event.persisted)releasePageResources()});
function resourceStatus(){
 const worker=resourceMetrics.workerResources||{};
 return {
  ...resourceMetrics,
  scratchCanvasOutstanding:Math.max(0,resourceMetrics.scratchCanvasesCreated-resourceMetrics.scratchCanvasesReleased),
  batchResultCount:batchResultsData.length,batchResultBytes:batchResultsBytes,batchResultUrls:batchDownloadUrls.length,
  transientDownloadUrls:transientDownloadUrls.size,
  sourcePixels:src?Math.max(0,Number(src.width)||0)*Math.max(0,Number(src.height)||0):0,
  workerSourceCount:worker.sourceCount||0,workerSourcePixels:worker.sourcePixels||0,
  videoFramePixels:videoFrameCanvas?Math.max(0,videoFrameCanvas.width)*Math.max(0,videoFrameCanvas.height):0,
  mainBaseCacheHits:mainBaseCache.hits,mainBaseCacheMisses:mainBaseCache.misses,
  canvasRecovery:canvasRecoveryActive?"recovering":"idle"
 };
}
function stopVideoExport(interrupted=true){
 if(videoExportStarting){
  videoExportGeneration++;videoExportStarting=false;
  $("videoExport").disabled=!$("videoSource").src;
  $("videoTimeline").disabled=false;$("videoPlay").textContent="▶ Воспроизвести";
  return true;
 }
 if(videoRecorder&&videoRecorder.state!=="inactive"){
  videoExportInterrupted=interrupted;
  try{videoRecorder.stop();return true}catch(e){say("Не удалось завершить запись WebM")}
 }
 return false;
}
async function exportProcessedVideo(){
 const video=$("videoSource"),canvas=$("videoOutput");
 if(!video.src||!video.videoWidth){say("Сначала загрузите видео");return}
 if(videoOfflineExporting){say("Сначала завершите offline-экспорт видео");return}
 if(videoGifExporting){say("Сначала завершите экспорт GIF");return}
 if(videoExportStarting||(videoRecorder&&videoRecorder.state!=="inactive")){say("Запись уже выполняется");return}
 if(!canvas.captureStream||typeof MediaRecorder==="undefined"){say("Запись WebM не поддерживается этим браузером");return}
 videoExportStarting=true;const generation=++videoExportGeneration;
 // Lock controls before the first await to prevent seeking or duplicate starts during preparation.
 $("videoExport").disabled=true;$("videoTimeline").disabled=true;$("videoPlay").textContent="■ Отменить экспорт";
 let stream=null,audioStream=null,recorder=null;
 try{
  video.pause();
  if(video.currentTime>.05){
   await new Promise((resolve,reject)=>{
    let done=false;
    const finish=()=>{if(done)return;done=true;clearTimeout(timer);video.removeEventListener("seeked",finish);video.removeEventListener("error",fail);resolve()};
    const fail=()=>{if(done)return;done=true;clearTimeout(timer);video.removeEventListener("seeked",finish);video.removeEventListener("error",fail);reject(Error("Не удалось перемотать видео"))};
    const timer=setTimeout(finish,1500);
    video.addEventListener("seeked",finish,{once:true});video.addEventListener("error",fail,{once:true});video.currentTime=0;
   });
  }else video.currentTime=0;
  if(generation!==videoExportGeneration||mode!=="video")return;
  await renderVideoFrame();
  if(generation!==videoExportGeneration||mode!=="video")return;
  stream=canvas.captureStream(30);
  try{if(video.captureStream)audioStream=video.captureStream();else if(video.mozCaptureStream)audioStream=video.mozCaptureStream()}catch(e){}
  if(audioStream)audioStream.getAudioTracks().forEach(t=>stream.addTrack(t));
  const mime=["video/webm;codecs=vp9,opus","video/webm;codecs=vp8,opus","video/webm"].find(t=>MediaRecorder.isTypeSupported(t))||"";
  recorder=new MediaRecorder(stream,mime?{mimeType:mime}:undefined);
  videoRecorder=recorder;videoExportStream=stream;videoAudioStream=audioStream;videoChunks=[];videoExportInterrupted=false;
  recorder.ondataavailable=e=>{if(e.data&&e.data.size)videoChunks.push(e.data)};
  recorder.onerror=()=>{say("Ошибка записи WebM");stopVideoExport(true)};
  recorder.onstop=()=>{
   const blob=new Blob(videoChunks,{type:recorder.mimeType||"video/webm"});
   if(blob.size)download(blob,slug(videoName())+"-TGRMLither.webm");
   stream.getTracks().forEach(t=>t.stop());if(audioStream)audioStream.getTracks().forEach(t=>t.stop());
   videoExportStream=null;videoAudioStream=null;videoRecorder=null;videoChunks=[];
   if(mode!=="video")releaseVideoFrameBuffers({includeOutput:true});
   $("videoExport").disabled=false;$("videoTimeline").disabled=false;$("videoPlay").textContent="▶ Воспроизвести";
   say(!blob.size?"Не удалось получить данные видео":videoExportInterrupted?"Запись остановлена · частичный WebM сохранён":"Обработанное видео экспортировано");
  };
  recorder.start(250);videoExportStarting=false;
  await video.play();
  if(videoRecorder!==recorder||mode!=="video"||recorder.state!=="recording"){if(videoRecorder===recorder)stopVideoExport(true);return}
  if(!videoRaf)videoRaf=requestAnimationFrame(videoLoop);
  video.onended=()=>{if(videoRecorder===recorder)stopVideoExport(false);$("videoPlay").textContent="▶ Воспроизвести"};
  $("videoPlay").textContent="■ Остановить запись";say("Записываю обработанное видео…");
 }catch(e){
  if(recorder&&videoRecorder===recorder&&recorder.state!=="inactive")stopVideoExport(true);
  else{
   if(stream)stream.getTracks().forEach(t=>t.stop());if(audioStream)audioStream.getTracks().forEach(t=>t.stop());
   if(generation===videoExportGeneration){
    videoExportStarting=false;videoRecorder=null;videoExportStream=null;videoAudioStream=null;
    $("videoExport").disabled=false;$("videoTimeline").disabled=false;$("videoPlay").textContent="▶ Воспроизвести";
    say("Не удалось начать экспорт WebM");
   }
  }
 }
}
function videoName(){return ($("videoFilename").textContent||"video").replace(/\.[^.]+$/,"")}
// Live Camera workspace: local webcam frames run through the same bounded raster pipeline.
let liveStream=null,liveVideo=null,liveRaf=0,liveFrameCanvas=null,liveFrameContext=null,liveWorkerBusy=false,liveFrameQueued=false,liveFrameRevision=0,liveLastRender=0,liveFacing="environment",liveMirror=false,liveStarting=false,liveFrameReady=false;
let liveRecorder=null,liveRecorderStream=null,liveRecorderAudio=null,liveRecorderChunks=[],liveRecorderSave=false;
let liveGif=null;
let liveQualityLevel=0,livePerfSamples=[],livePerfFps=0,liveLastAdapt=0;
const LIVE_QUALITY_LEVELS=[1,.75,.55,.4,.28];
const LIVE_GIF_FPS=10,LIVE_GIF_MAX_FRAMES=50,LIVE_GIF_MAX_SECONDS=5,LIVE_GIF_MAX_PIXELS=120000000,LIVE_GIF_MAX_BYTES=64*1024*1024;
function liveAdaptiveLevel(fps,level){
 const current=clamp(Math.round(Number(level)||0),0,LIVE_QUALITY_LEVELS.length-1);
 if(!Number.isFinite(fps)||fps<=0)return current;
 if(fps<15)return Math.min(LIVE_QUALITY_LEVELS.length-1,current+1);
 if(fps>=21)return Math.max(0,current-1);
 return current;
}
function liveResetPerf(){liveQualityLevel=0;livePerfSamples=[];livePerfFps=0;liveLastAdapt=performance.now()}
function liveRecordPerf(now){
 const timestamp=Number.isFinite(now)?now:performance.now();
 livePerfSamples.push(timestamp);while(livePerfSamples.length&&timestamp-livePerfSamples[0]>1400)livePerfSamples.shift();
 if(livePerfSamples.length>=2){
  const span=(livePerfSamples[livePerfSamples.length-1]-livePerfSamples[0])/1000;
  if(span>.25)livePerfFps=Math.round((livePerfSamples.length-1)/span*10)/10;
 }
 if(livePerfSamples.length>=6&&timestamp-liveLastAdapt>(livePerfFps<8?1300:2200)){
  const next=liveAdaptiveLevel(livePerfFps,liveQualityLevel);
  if(next!==liveQualityLevel){
   const direction=next>liveQualityLevel?"снижено":"повышено";liveQualityLevel=next;liveLastAdapt=timestamp;livePerfSamples=[];
   say("Live Camera: качество "+direction+" до "+Math.round(LIVE_QUALITY_LEVELS[next]*100)+"% для плавности");
  }
 }
 updateLiveUI();
}
function updateLiveUI(){
 const start=$("liveStart");if(!start)return;
 const active=!!liveStream,recording=!!(liveRecorder&&liveRecorder.state!=="inactive"),gifActive=!!liveGif,ready=active&&liveFrameReady;
 $("liveStage")?.classList.toggle("is-live",active);
 if($("liveEmpty"))$("liveEmpty").style.display=active?"none":"block";
 start.textContent=active?"■ Остановить":"● Включить камеру";start.disabled=liveStarting;
 if($("liveEmptyStart"))$("liveEmptyStart").disabled=liveStarting;
 if($("liveSwitch"))$("liveSwitch").disabled=!active||liveStarting||gifActive;
 if($("liveMirror")){$("liveMirror").disabled=!active||gifActive; $("liveMirror").setAttribute("aria-pressed",String(liveMirror))}
 if($("liveSnapshot"))$("liveSnapshot").disabled=!ready||gifActive;
 if($("liveRecord")){$("liveRecord").textContent=recording?"■ Остановить запись":"● Запись WebM";$("liveRecord").classList.toggle("recording",recording);$("liveRecord").disabled=recording?false:(!ready||gifActive)}
 if($("liveGif")){$("liveGif").textContent=gifActive?(liveGif.frames?"■ GIF · "+liveGif.frames:"■ Остановить GIF"):"● GIF";$("liveGif").classList.toggle("recording",gifActive);$("liveGif").disabled=!gifActive&&(!ready||recording)}
 if($("liveFilename"))$("liveFilename").textContent=liveStarting?"Запрос доступа к камере…":active?(liveFrameReady?"Камера · "+(liveVideo?.videoWidth||"?")+" × "+(liveVideo?.videoHeight||"?")+" · локально":"Камера · подготовка кадра…"):"Камера не активна";
 const perf=$("livePerf");
 if(perf){
  perf.hidden=!active;
  if(active){
   const outputNode=$("liveOutput"),fpsText=livePerfFps>0?Math.round(livePerfFps)+" fps":"… fps",sizeText=(outputNode?.width||"?")+"×"+(outputNode?.height||"?");
   perf.textContent=fpsText+" · "+sizeText+(liveQualityLevel>0?" · авто "+Math.round(LIVE_QUALITY_LEVELS[liveQualityLevel]*100)+"%":"");
   perf.classList.toggle("is-warn",liveQualityLevel>0);
   perf.title="Реальная частота обработки кадров. При просадке ниже 15 fps качество снижается автоматически, при 21+ fps возвращается.";
  }
 }
}
async function renderLiveFrame(){
 const canvas=$("liveOutput");
 if(mode!=="live"||!liveStream||!liveVideo||liveVideo.readyState<2||liveVideo.videoWidth<16||liveVideo.videoHeight<16||!canvas)return false;
 const budget=2400000,baseScale=Math.min(1,Math.sqrt(budget/(liveVideo.videoWidth*liveVideo.videoHeight))),scale=baseScale*(LIVE_QUALITY_LEVELS[liveQualityLevel]||1);
 const width=Math.max(1,Math.round(liveVideo.videoWidth*scale)),height=Math.max(1,Math.round(liveVideo.videoHeight*scale));
 if(!liveFrameCanvas){liveFrameCanvas=document.createElement("canvas");liveFrameContext=liveFrameCanvas.getContext("2d",{willReadFrequently:true})}
 if(!liveFrameContext)return false;
 if(liveFrameCanvas.width!==width)liveFrameCanvas.width=width;
 if(liveFrameCanvas.height!==height)liveFrameCanvas.height=height;
 if(liveMirror){liveFrameContext.save();liveFrameContext.translate(width,0);liveFrameContext.scale(-1,1);liveFrameContext.drawImage(liveVideo,0,0,width,height);liveFrameContext.restore()}
 else liveFrameContext.drawImage(liveVideo,0,0,width,height);
 const cfg=cloneSettings(s);
 if(processingWorker&&shouldUseProcessingWorker(liveFrameCanvas)){
  if(liveWorkerBusy){liveFrameQueued=true;return false}
  liveWorkerBusy=true;const revision=++liveFrameRevision;
  try{
   const bitmap=await createWorkerBitmap(liveFrameCanvas);
   const result=await workerRequest({type:"process",kind:"video",bitmap,cfg,paletteColors:paletteColorsFor(cfg)},[bitmap]);
   if(revision!==liveFrameRevision||mode!=="live"){closeImageBitmap(result.bitmap);return false}
   drawRenderedImageToCanvas(canvas,result.bitmap,result);document.body.dataset.liveProcessingEngine="worker";
  }catch(error){
   if(processingWorker)disableProcessingWorker(error);
   if(revision!==liveFrameRevision||mode!=="live")return false;
   const fallback=renderProcessingCanvas(liveFrameCanvas,cfg,"video");
   try{drawRenderedImageToCanvas(canvas,fallback,fallback)}finally{releaseCanvasBuffer(fallback)}
   document.body.dataset.liveProcessingEngine="main";
  }finally{
   liveWorkerBusy=false;
   if(liveFrameQueued&&mode==="live"){liveFrameQueued=false;requestAnimationFrame(()=>renderLiveFrame())}
  }
 }else{
  document.body.dataset.liveProcessingEngine="main";
  const revision=++liveFrameRevision,result=renderProcessingCanvas(liveFrameCanvas,cfg,"video");
  try{if(revision!==liveFrameRevision)return false;drawRenderedImageToCanvas(canvas,result,result)}finally{releaseCanvasBuffer(result)}
 }
 canvas.style.imageRendering=["floyd","atkinson","bayer2","bayer4","bayer8","pixel"].includes(cfg.algorithm)?"pixelated":"auto";
 liveFrameReady=true;liveLastRender=performance.now();if(liveGif)captureLiveGifFrame(liveLastRender);liveRecordPerf(liveLastRender);return true;
}
function liveLoop(now){
 if(mode!=="live"||!liveStream){liveRaf=0;return}
 const timestamp=Number.isFinite(now)?now:performance.now();
 if(timestamp-liveLastRender>=1000/24)renderLiveFrame();
 liveRaf=requestAnimationFrame(liveLoop);
}
async function startLiveCamera(){
 if(liveStream||liveStarting)return !!liveStream;
 if(!navigator.mediaDevices?.getUserMedia){say("Камера недоступна: браузер не поддерживает доступ к камере");return false}
 liveStarting=true;updateLiveUI();
 const video=liveVideo||(liveVideo=$("liveSource")||document.createElement("video"));
 video.muted=true;video.playsInline=true;video.autoplay=true;video.setAttribute("playsinline","");video.setAttribute("muted","");
 try{
  const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:liveFacing},width:{ideal:1280},height:{ideal:720}},audio:false});
  if(mode!=="live"){stream.getTracks().forEach(track=>{try{track.stop()}catch(error){}});liveStarting=false;updateLiveUI();return false}
  liveFrameReady=false;liveStream=stream;video.srcObject=stream;
  await new Promise((resolve,reject)=>{
   let settled=false;const done=ok=>{if(settled)return;settled=true;clearTimeout(timer);video.onloadedmetadata=null;video.onresize=null;video.onplaying=null;video.onerror=null;ok?resolve():reject(Error("Камера не запустилась"))};
   const ready=()=>video.videoWidth>=16&&video.videoHeight>=16?done(true):undefined;
   const timer=setTimeout(()=>done(video.videoWidth>=16&&video.videoHeight>=16),8000);
   video.onloadedmetadata=ready;video.onresize=ready;video.onplaying=ready;video.onerror=()=>done(false);
   video.play().then(ready).catch(()=>{});
  });
  liveStarting=false;liveLastRender=0;liveResetPerf();updateLiveUI();if(!liveRaf)liveRaf=requestAnimationFrame(liveLoop);
  say("Камера включена · обработка локальна");return true;
 }catch(error){
  liveStarting=false;if(liveStream){for(const track of liveStream.getTracks())try{track.stop()}catch(stopError){}liveStream=null}
  video.srcObject=null;
  const reason=error?.name==="NotAllowedError"?"Доступ к камере запрещён. Разрешите его в адресной строке браузера.":error?.name==="NotFoundError"?"Камера не найдена. Подключите устройство и повторите.":error?.name==="NotReadableError"?"Камера занята другим приложением.":"Не удалось открыть камеру.";
  say(reason);updateLiveUI();return false;
 }
}
function stopLiveCamera({saveRecording=false}={}){
 liveStarting=false;liveFrameReady=false;liveFrameRevision++;liveFrameQueued=false;
 if(liveRaf)cancelAnimationFrame(liveRaf);liveRaf=0;
 if(liveGif)finishLiveGif(!!saveRecording);
 if(liveRecorder&&liveRecorder.state!=="inactive"){liveRecorderSave=!!saveRecording;try{liveRecorder.stop()}catch(error){}}
 if(liveStream){for(const track of liveStream.getTracks())try{track.stop()}catch(error){}}
 liveStream=null;
 if(liveVideo){try{liveVideo.pause()}catch(error){}liveVideo.srcObject=null}
 if(liveFrameCanvas){liveFrameCanvas.width=1;liveFrameCanvas.height=1}
 const output=$("liveOutput");if(output&&(!liveRecorder||liveRecorder.state==="inactive")){output.width=1;output.height=1}
 liveLastRender=0;liveResetPerf();updateLiveUI();
}
async function toggleLiveCamera(){if(liveStarting)return;if(liveStream){stopLiveCamera({saveRecording:true});say("Камера остановлена");return}await startLiveCamera()}
async function switchLiveCamera(){
 if(liveStarting||!liveStream)return;
 const previous=liveFacing;liveFacing=liveFacing==="environment"?"user":"environment";liveMirror=false;
 stopLiveCamera({saveRecording:false});
 const ok=await startLiveCamera();
 if(!ok){liveFacing=previous;say("Не удалось переключить камеру")}
}
async function toggleLiveRecording(){
 if(liveRecorder&&liveRecorder.state!=="inactive"){liveRecorderSave=true;try{liveRecorder.stop()}catch(error){}return}
 if(liveGif){say("Сначала остановите запись GIF");return}
 const canvas=$("liveOutput");
 if(!liveStream||!canvas||canvas.width<2||!canvas.captureStream||typeof MediaRecorder==="undefined"){say("Запись WebM недоступна: включите камеру и дождитесь первого кадра");return}
 let stream=null,audio=null;
 try{
  stream=canvas.captureStream(30);
  try{if(navigator.mediaDevices?.getUserMedia){audio=await navigator.mediaDevices.getUserMedia({audio:true});audio.getAudioTracks().forEach(track=>stream.addTrack(track))}}catch(error){audio=null}
  if(!liveStream||mode!=="live"){stream.getTracks().forEach(track=>track.stop());audio?.getTracks().forEach(track=>track.stop());return}
  const mime=["video/webm;codecs=vp9,opus","video/webm;codecs=vp8,opus","video/webm"].find(type=>MediaRecorder.isTypeSupported(type))||"";
  const recorder=new MediaRecorder(stream,mime?{mimeType:mime}:undefined);
  liveRecorder=recorder;liveRecorderStream=stream;liveRecorderAudio=audio;liveRecorderChunks=[];liveRecorderSave=false;
  recorder.ondataavailable=event=>{if(event.data&&event.data.size)liveRecorderChunks.push(event.data)};
  recorder.onerror=()=>{say("Ошибка записи камеры");liveRecorderSave=false;try{if(recorder.state!=="inactive")recorder.stop()}catch(error){}};
  recorder.onstop=()=>{
   const save=liveRecorderSave,chunks=liveRecorderChunks,mimeType=recorder.mimeType||"video/webm";
   stream.getTracks().forEach(track=>track.stop());audio?.getTracks().forEach(track=>track.stop());
   if(liveRecorder===recorder){liveRecorder=null;liveRecorderStream=null;liveRecorderAudio=null;liveRecorderChunks=[];liveRecorderSave=false}
   if(save){const blob=new Blob(chunks,{type:mimeType});if(blob.size){download(blob,"TGRMLither-live-camera.webm");say("Запись камеры сохранена · WebM")}else say("Запись камеры пуста")}
   updateLiveUI();
  };
  recorder.start(250);liveRecorderSave=false;updateLiveUI();say("Запись камеры · WebM"+(audio?" со звуком":" без звука"));
 }catch(error){
  if(stream)stream.getTracks().forEach(track=>track.stop());if(audio)audio.getTracks().forEach(track=>track.stop());
  say("Не удалось начать запись камеры");
 }
}
function captureLiveGifFrame(now){
 const state=liveGif;if(!state)return;
 const canvas=$("liveOutput");if(!canvas||canvas.width<2||canvas.height<2)return;
 const timestamp=Number.isFinite(now)?now:performance.now();
 if(state.frames>0&&timestamp-state.lastCaptureAt<1000/LIVE_GIF_FPS-4)return;
 if(state.width!==canvas.width||state.height!==canvas.height){
  if(state.frames>0){finishLiveGif(true);return}
  state.width=canvas.width;state.height=canvas.height;
 }
 if(state.width*state.height*(state.frames+1)>LIVE_GIF_MAX_PIXELS){finishLiveGif(true);return}
 try{
  if(state.frames===0)state.startedAt=timestamp;
  if(!state.writer)state.writer=TGRMGifEncoder.create({width:state.width,height:state.height,loop:true,delayMs:1000/LIVE_GIF_FPS,maxColors:256,maxBytes:LIVE_GIF_MAX_BYTES});
  const context=canvas.getContext("2d",{willReadFrequently:true});if(!context)throw Error("Не удалось прочитать кадр камеры для GIF");
  state.writer.addFrame(context.getImageData(0,0,state.width,state.height),{delayMs:1000/LIVE_GIF_FPS});
  state.frames++;state.lastCaptureAt=timestamp;
  if(state.frames>=LIVE_GIF_MAX_FRAMES||timestamp-state.startedAt>=LIVE_GIF_MAX_SECONDS*1000)finishLiveGif(true);
 }catch(error){finishLiveGif(false,error?.message||"Не удалось записать GIF камеры")}
}
function finishLiveGif(save=true,message=""){
 const state=liveGif;if(!state)return;
 liveGif=null;
 if(save&&state.writer&&state.frames>=2){
  try{
   const bytes=state.writer.finish(),blob=new Blob([bytes],{type:"image/gif"});
   if(blob.size){download(blob,"TGRMLither-live-camera.gif");say("GIF камеры сохранён · "+state.frames+" кадров · "+formatFileSize(blob.size));try{updateLiveUI()}catch(error){}return}
  }catch(error){message=error?.message||"Не удалось завершить GIF камеры"}
 }
 if(message)say(message);else if(save&&state.frames<2)say("GIF камеры: слишком мало кадров");
 try{updateLiveUI()}catch(error){}
}
function toggleLiveGif(){
 if(liveGif){finishLiveGif(true);return}
 if(!window.TGRMGifEncoder||typeof TGRMGifEncoder.create!=="function"){say("GIF-кодировщик не загружен");return}
 const canvas=$("liveOutput");
 if(!liveStream||!liveFrameReady||!canvas||canvas.width<2||canvas.height<2){say("Сначала включите камеру и дождитесь кадра");return}
 if(liveRecorder&&liveRecorder.state!=="inactive"){say("Сначала остановите запись WebM");return}
 if(canvas.width*canvas.height*2>LIVE_GIF_MAX_PIXELS){say("Кадр камеры слишком большой для GIF");return}
 liveGif={writer:null,frames:0,startedAt:0,lastCaptureAt:0,width:canvas.width,height:canvas.height};
 updateLiveUI();say("Запись GIF камеры · до 5 секунд");
}
function liveSnapshotToEditor(){
 const canvas=$("liveOutput");
 if(!liveStream||!canvas||canvas.width<2||canvas.height<2){say("Сначала включите камеру и дождитесь кадра");return}
 const snapshot=document.createElement("canvas");snapshot.width=canvas.width;snapshot.height=canvas.height;
 const context=snapshot.getContext("2d");if(!context){say("Не удалось создать снимок");return}
 context.drawImage(canvas,0,0);
 setMode("editor");loadImage(snapshot,"camera-snapshot-"+Date.now().toString(36)+".png",false);quickStartComplete("image");say("Снимок камеры открыт в Редакторе");
}
const ANIMATION_STORAGE_KEY="tgrmlither-animation";
const QUICK_START_STORAGE_KEY="tgrmlither-quickstart-v1";
const RECIPE_HASH_PREFIX="#recipe=",MAX_RECIPE_CODE_LENGTH=12000;
const PREVIEW_BEHAVIOUR_KEY="tgrmlither-preview-behaviour";
const PALETTE_LOCKS_KEY="tgrmlither-palette-locks";
const EFFECT_LOCKS_STORAGE_KEY="tgrmlither-effect-locks";
function normaliseEffectLocks(input,strict=false){
 if(!input||typeof input!=="object"||Array.isArray(input)){if(strict)throw Error("Некорректные блокировки эффектов");return{}}
 const clean={};
 for(const [scope,entries] of Object.entries(input)){
  if(!WORKSPACE_NAMES.includes(scope)||!entries||typeof entries!=="object"||Array.isArray(entries)){
   if(strict)throw Error("Некорректная область блокировок эффектов");continue;
  }
  const flags={};
  for(const [effect,locked] of Object.entries(entries)){
   if(!EFFECT_KEYS.includes(effect)||typeof locked!=="boolean"){
    if(strict)throw Error("Некорректная блокировка эффекта");continue;
   }
   if(locked)flags[effect]=true;
  }
  if(Object.keys(flags).length)clean[scope]=flags;
 }
 return clean;
}
const AnimationEngine=window.TGRMAnimationEngine;
let animationClip=AnimationEngine.normalise(loadStore(ANIMATION_STORAGE_KEY,null));
let animationHistoryPast=[],animationHistoryFuture=[],animationDurationInputTimer=0,animationSelectedKeys=[],animationKeyClipboard=null;
let animationScrubBase=null,animationCurrentMs=0,animationPlaying=false,animationRaf=0,animationPlayBase=null,animationPlayEpoch=0,animationLastFrameAt=0,animationFrameBusy=false,animationPreviewActive=false,animationScrubPreviewed=false,animationPreviewFrame=null,animationExporting=false,animationCancelRequested=false,animationScrubRequest=0;
let paletteLocks=loadStore(PALETTE_LOCKS_KEY,{});
let effectLocks=normaliseEffectLocks(loadStore(EFFECT_LOCKS_STORAGE_KEY,{}));
let previewBehaviour=loadStore(PREVIEW_BEHAVIOUR_KEY,"live");
if(!["live","balanced","still"].includes(previewBehaviour))previewBehaviour="live";
let previewRenderTimer=0;
const ANIMATION_EXPORT_MAX_FRAMES=600,ANIMATION_EXPORT_MAX_BYTES=48*1024*1024,ANIMATION_VIDEO_MAX_BYTES=128*1024*1024;
const ANIMATION_GIF_MAX_FRAMES=300,ANIMATION_GIF_MAX_PIXELS=200000000,ANIMATION_GIF_MAX_BYTES=96*1024*1024;
function animationTrackLabel(path){
 const labels={algorithm:"Алгоритм",scale:"Шаг дизеринга",markScale:"Размер паттерна",blend:"Смешивание с оригиналом",smoothing:"Сглаживание",levels:"Количество цветов",threshold:"Порог",patternAngle:"Угол паттерна",patternShape:"Форма точки",depth:"Глубина",contrast:"Контраст",brightness:"Яркость",midtones:"Средние тона",highlights:"Света",blur:"Размытие",invert:"Инверсия",palette:"Палитра",colorMode:"Цветовой режим",qualityMode:"Качество",serpentine:"Serpentine",shape:"Форма Shape Lab",jitter:"Вариативность формы",shapeDistribution:"Распределение формы",shapeRotation:"Поворот Shape Lab",asciiWidth:"Ширина ASCII",asciiDepth:"Глубина ASCII",asciiCellSize:"Размер ячейки ASCII",asciiOffset:"Смещение ASCII",neoGlowLength:"Длина Neo Glow",neoGlowBrightness:"Яркость Neo Glow",neoGlowVisibility:"Видимость Neo Glow",neoGlowPhase:"Фаза Neo Glow"};
 if(path.startsWith("effectStrength."))return "Интенсивность · "+path.slice(15);
 if(path.startsWith("effectParams.")){const parts=path.split("."),meta=EFFECT_PARAM_DEFS[parts[1]]?.[parts[2]];return "Эффект "+(parts[1]||"")+" · "+(meta?meta[1]:parts[2]||"")}
 if(path.startsWith("effects."))return "Эффект · "+path.slice(8)+" · вкл/выкл";
 if(path.startsWith("algorithmLayers.")){const parts=path.split(".");return "Слой "+(Number(parts[1])+1)+" · "+({opacity:"непрозрачность",enabled:"включён",algorithm:"алгоритм",blend:"смешивание"}[parts[2]]||parts[2])}
 if(path.startsWith("shapeBands.")){const parts=path.split(".");return "Полоса "+(Number(parts[1])+1)+" · "+({size:"размер",rotation:"поворот",shape:"форма",color:"цвет"}[parts[2]]||parts[2])}
 return labels[path]||path;
}
function animationPersist(){
 const candidate=AnimationEngine.normalise(animationClip);
 if(!store(ANIMATION_STORAGE_KEY,candidate)){animationClip=AnimationEngine.normalise(loadStore(ANIMATION_STORAGE_KEY,null));animationRefreshUI();animationSetStatus("Не удалось сохранить клип. Предыдущая версия восстановлена.");return false}
 animationClip=candidate;return true;
}
function animationPushHistory(previousClip){
 if(!previousClip)return;
 const snapshot=AnimationEngine.normalise(previousClip);
 if(animationHistoryPast.length&&JSON.stringify(animationHistoryPast[animationHistoryPast.length-1])===JSON.stringify(snapshot))return;
 animationHistoryPast.push(snapshot);if(animationHistoryPast.length>60)animationHistoryPast.shift();
 animationHistoryFuture=[];animationUpdateHistoryButtons();
}
function animationUpdateHistoryButtons(){
 const undo=$("animationUndo"),redo=$("animationRedo"),locked=animationPlaying||animationExporting;
 if(undo)undo.disabled=locked||!animationHistoryPast.length;
 if(redo)redo.disabled=locked||!animationHistoryFuture.length;
}
function animationRestoreHistoryClip(clip,message){
 animationClip=AnimationEngine.normalise(clip);
 animationCurrentMs=Math.min(animationCurrentMs,animationClip.durationMs);
 if(!animationPersist())return false;
 if($("animationDuration"))$("animationDuration").value=String(animationClip.durationMs/1000);
 animationRefreshUI();animationUpdateHistoryButtons();if(message)say(message);return true;
}
function animationUndo(){
 if(animationPlaying||animationExporting||!animationHistoryPast.length)return;
 const current=AnimationEngine.normalise(animationClip),previous=animationHistoryPast.pop();
 animationHistoryFuture.push(current);animationRestoreHistoryClip(previous,"Действие в таймлайне отменено");
}
function animationRedo(){
 if(animationPlaying||animationExporting||!animationHistoryFuture.length)return;
 const current=AnimationEngine.normalise(animationClip),next=animationHistoryFuture.pop();
 animationHistoryPast.push(current);animationRestoreHistoryClip(next,"Действие в таймлайне повторено");
}
function animationApplyMeta(patch,{fromInput=false}={}){
 const previousClip=AnimationEngine.normalise(animationClip),candidate=AnimationEngine.normalise({...animationClip,...patch});
 if(JSON.stringify(candidate)===JSON.stringify(previousClip)){if(!fromInput)animationRefreshUI();return false}
 animationClip=candidate;animationCurrentMs=Math.min(animationCurrentMs,animationClip.durationMs);
 if(!animationPersist())return false;
 if(JSON.stringify(previousClip)!==JSON.stringify(animationClip))animationPushHistory(previousClip);
 if(fromInput){
  const scrub=$("animationScrub");if(scrub){scrub.max=String(animationClip.durationMs);scrub.value=String(animationCurrentMs)}
  const time=$("animationTimeLabel"),end=$("animationEndLabel");if(time)time.textContent=animationFormatTime(animationCurrentMs);if(end)end.textContent=animationFormatTime(animationClip.durationMs);
  animationRenderLanes();animationUpdateHistoryButtons();
 }else animationRefreshUI();
 return true;
}
function animationRandomize(){
 if(animationPlaying){say("Сначала остановите воспроизведение");return false}
 if(animationExporting){say("Сначала завершите или отмените экспорт");return false}
 if(!src){say("Сначала загрузите изображение");return false}
 animationResetScrubPreview();
 const base=cloneSettings(animationScrubBase||s);
 const pick=list=>list[Math.floor(Math.random()*list.length)],rnd=(min,max)=>min+Math.random()*(max-min);
 const durationMs=pick([1500,2000,2500,3000,4000,5000]),fps=pick([12,15,24,30]);
 const previousClip=AnimationEngine.normalise(animationClip);
 let clip=AnimationEngine.normalise({durationMs,fps,loop:true,tracks:{}});
 const hasPath=path=>{const value=AnimationEngine.getPath(base,path);return typeof value==="number"&&Number.isFinite(value)};
 const waveDefs=[{path:"threshold",min:10,max:30},{path:"brightness",min:10,max:28},{path:"contrast",min:8,max:24},{path:"scale",min:1,max:4},{path:"markScale",min:12,max:40},{path:"patternAngle",min:18,max:60},{path:"levels",min:1,max:3},{path:"jitter",min:10,max:35},{path:"shapeRotation",min:15,max:50}].filter(entry=>hasPath(entry.path));
 const keyDefs=[{path:"scale",delta:6,min:1,max:24},{path:"threshold",delta:35,min:-70,max:70},{path:"levels",delta:4,min:2,max:16},{path:"contrast",delta:35,min:60,max:170},{path:"brightness",delta:32,min:-70,max:70},{path:"patternAngle",delta:80,min:0,max:180},{path:"markScale",delta:45,min:25,max:175},{path:"jitter",delta:35,min:0,max:80},{path:"depth",delta:30,min:0,max:100},{path:"blur",delta:2.5,min:0,max:5},{path:"shapeRotation",delta:60,min:-170,max:170}].filter(entry=>hasPath(entry.path));
 if(mode==="script")keyDefs.unshift(...[{path:"asciiWidth",delta:40,min:32,max:220},{path:"asciiOffset",delta:40,min:-100,max:100}].filter(entry=>hasPath(entry.path)));
 if(!waveDefs.length&&!keyDefs.length){say("Нет параметров, доступных для случайной анимации");return false}
 const kinds=[{id:"wave",label:"волна параметров"},{id:"keys",label:"ключевые кадры"},{id:"mix",label:"волна и ключи"}].filter(kind=>kind.id==="wave"?waveDefs.length:kind.id==="keys"?keyDefs.length:waveDefs.length&&keyDefs.length);
 const kind=pick(kinds),wave=pick(["sine","triangle","saw","square"]),used=new Set(),names=[];
 const addOsc=entry=>{
  if(!entry||used.has(entry.path))return;
  clip=AnimationEngine.setOscillator(clip,entry.path,{wave,amount:Math.round(rnd(entry.min,entry.max)),frequency:Number(rnd(.25,1).toFixed(2)),phase:Number(rnd(0,Math.PI*2).toFixed(2))});
  used.add(entry.path);names.push(animationTrackLabel(entry.path));
 };
 const addKeys=entry=>{
  if(!entry||used.has(entry.path))return;
  const current=Math.round(Number(AnimationEngine.getPath(base,entry.path))||0),dir=Math.random()<.5?-1:1,easing=pick(["easeInOut","easeOut","easeIn","linear"]),mid=clamp(Math.round(current+dir*rnd(entry.delta*.5,entry.delta*.9)),entry.min,entry.max);
  if(mid===current)return;
  clip=AnimationEngine.setKeyframe(clip,entry.path,0,current,easing);
  clip=AnimationEngine.setKeyframe(clip,entry.path,Math.round(durationMs/2),mid,easing);
  clip=AnimationEngine.setKeyframe(clip,entry.path,durationMs,current,"linear");
  used.add(entry.path);names.push(animationTrackLabel(entry.path));
 };
 const shuffle=list=>[...list].sort(()=>Math.random()-.5);
 if(kind.id==="wave"||kind.id==="mix"){const pool=shuffle(waveDefs),count=kind.id==="mix"?1:pick([1,1,2]);for(const entry of pool.slice(0,count))addOsc(entry)}
 if(kind.id==="keys"||kind.id==="mix"){const pool=shuffle(keyDefs),count=kind.id==="mix"?1:pick([1,2]);for(const entry of pool.slice(0,count))addKeys(entry)}
 if(!used.size){if(waveDefs.length)addOsc(waveDefs[0]);else addKeys(keyDefs[0])}
 if(!used.size){say("Не удалось подобрать случайную анимацию");return false}
 clip=AnimationEngine.normalise({...clip,durationMs,fps,loop:true});
 animationClip=clip;
 if(!animationPersist())return false;
 if(JSON.stringify(previousClip)!==JSON.stringify(animationClip))animationPushHistory(previousClip);
 animationCurrentMs=0;animationRefreshUI();
 say("Случайная анимация: "+kind.label+" · "+[...new Set(names)].join(", ")+" · "+(durationMs/1000)+" с · "+fps+" fps");
 return true;
}
function openAnimationHelp(){
 if(!ANIMATION_MODES.includes(mode))setMode("editor");
 const dock=$("animationDock"),help=$("animationHelp");if(!dock||!help)return;
 if(dock.classList.contains("is-collapsed")){const toggle=$("animationDockToggle");if(toggle)toggle.click()}
 help.open=true;
 try{help.scrollIntoView({block:"nearest"})}catch(error){}
 const summary=help.querySelector("summary");if(summary)try{summary.focus({preventScroll:true})}catch(error){}
}
function animationKeyId(path,timeMs){return path+"|"+Math.round(Number(timeMs)||0)}
function animationPruneSelection(){
 const valid=[],seen=new Set();
 for(const sel of animationSelectedKeys){
  if(!sel||typeof sel.path!=="string")continue;
  const timeMs=Math.round(Number(sel.timeMs)||0),id=animationKeyId(sel.path,timeMs);
  if(seen.has(id))continue;
  const track=animationClip.tracks[sel.path];
  if(track&&track.keyframes.some(frame=>frame.timeMs===timeMs)){seen.add(id);valid.push({path:sel.path,timeMs})}
 }
 animationSelectedKeys=valid;return valid;
}
function animationToggleSelectedKey(path,timeMs){
 const id=animationKeyId(path,timeMs),index=animationSelectedKeys.findIndex(sel=>animationKeyId(sel.path,sel.timeMs)===id);
 if(index>=0)animationSelectedKeys.splice(index,1);else animationSelectedKeys.push({path,timeMs});
 animationUpdateKeyButtons();
}
function animationUpdateKeyButtons(){
 const locked=animationPlaying||animationExporting,selected=animationSelectedKeys.length;
 for(const [id,disabled] of [["animationCopyKeys",locked||!selected],["animationPasteKeys",locked||!animationKeyClipboard||!animationKeyClipboard.length],["animationDuplicateKeys",locked||!selected]]){const button=$(id);if(button)button.disabled=disabled}
}
function animationEaseValue(mode,t){
 if(mode==="easeIn")return t*t;
 if(mode==="easeOut")return 1-(1-t)*(1-t);
 if(mode==="easeInOut")return t<.5?2*t*t:1-Math.pow(-2*t+2,2)/2;
 if(mode==="step")return t>=1?1:0;
 return t;
}
function animationUpdateCurvePreview(){
 const select=$("animationEasing"),path=$("animationCurvePath"),button=$("animationCurveCycle");if(!select||!path)return;
 const easing=select.value;let d;
 if(easing==="step")d="M4 24H40V4";
 else{
  const points=[];
  for(let i=0;i<=24;i++){const t=i/24,x=4+t*36,y=24-animationEaseValue(easing,t)*20;points.push((i?"L":"M")+x.toFixed(2)+" "+y.toFixed(2))}
  d=points.join("");
 }
 path.setAttribute("d",d);
 if(button)button.title="Кривая: "+(select.selectedOptions?.[0]?.textContent||easing)+" · нажмите, чтобы перебрать";
}
function animationSetSelectedEasing(easing){
 const selected=animationPruneSelection();if(!selected.length)return false;
 const previousClip=AnimationEngine.normalise(animationClip);let clip=previousClip,changed=false;
 for(const sel of selected){
  const track=clip.tracks[sel.path],frame=track?.keyframes.find(item=>item.timeMs===sel.timeMs);
  if(!frame||frame.easing===easing)continue;
  clip=AnimationEngine.setKeyframe(clip,sel.path,sel.timeMs,frame.value,easing);changed=true;
 }
 if(!changed){animationUpdateCurvePreview();return false}
 animationClip=clip;if(!animationPersist())return false;
 if(JSON.stringify(previousClip)!==JSON.stringify(animationClip))animationPushHistory(previousClip);
 animationRefreshUI();say("Кривая перехода: "+($("animationEasing").selectedOptions?.[0]?.textContent||easing)+" · кадров: "+selected.length);return true;
}
function animationCycleEasing(){
 const select=$("animationEasing");if(!select)return;
 const options=Array.from(select.options).map(option=>option.value),next=options[(Math.max(0,options.indexOf(select.value))+1)%options.length];
 select.value=next;animationUpdateCurvePreview();
 if(animationSelectedKeys.length)animationSetSelectedEasing(next);
 else say("Кривая перехода: "+(select.selectedOptions?.[0]?.textContent||next));
}
function animationCopySelectedKeys(){
 const selected=animationPruneSelection();if(!selected.length){say("Сначала выберите ключевой кадр на дорожке");return false}
 const minTime=Math.min(...selected.map(sel=>sel.timeMs));animationKeyClipboard=[];
 for(const sel of selected){
  const track=animationClip.tracks[sel.path],frame=track?.keyframes.find(item=>item.timeMs===sel.timeMs);if(!frame)continue;
  animationKeyClipboard.push({path:sel.path,offsetMs:sel.timeMs-minTime,value:frame.value,easing:frame.easing});
 }
 animationUpdateKeyButtons();say("Скопировано ключевых кадров: "+animationKeyClipboard.length);return animationKeyClipboard.length>0;
}
function animationPasteKeys(){
 if(animationPlaying||animationExporting)return false;
 if(!animationKeyClipboard||!animationKeyClipboard.length){say("Буфер ключевых кадров пуст");return false}
 const previousClip=AnimationEngine.normalise(animationClip);let clip=previousClip;const pasted=[];
 try{
  for(const item of animationKeyClipboard){
   const target=clamp(Math.round(animationCurrentMs+item.offsetMs),0,clip.durationMs);
   clip=AnimationEngine.setKeyframe(clip,item.path,target,item.value,item.easing);pasted.push({path:item.path,timeMs:target});
  }
 }catch(error){say(error.message||"Не удалось вставить ключевые кадры");return false}
 animationClip=clip;if(!animationPersist())return false;
 if(JSON.stringify(previousClip)!==JSON.stringify(animationClip))animationPushHistory(previousClip);
 animationSelectedKeys=pasted;animationRefreshUI();say("Вставлено ключевых кадров: "+pasted.length+" · "+animationFormatTime(animationCurrentMs));return true;
}
function animationDuplicateSelectedKeys(){
 if(animationPlaying||animationExporting)return false;
 const selected=animationPruneSelection();if(!selected.length){say("Сначала выберите ключевой кадр на дорожке");return false}
 const shift=Math.max(100,Math.round(animationClip.durationMs*.1/10)*10),previousClip=AnimationEngine.normalise(animationClip);
 let clip=previousClip;const duplicated=[];
 for(const sel of selected){
  const track=previousClip.tracks[sel.path],frame=track?.keyframes.find(item=>item.timeMs===sel.timeMs);if(!frame)continue;
  const target=clamp(sel.timeMs+shift,0,clip.durationMs);if(target===sel.timeMs)continue;
  clip=AnimationEngine.setKeyframe(clip,sel.path,target,frame.value,frame.easing);duplicated.push({path:sel.path,timeMs:target});
 }
 if(!duplicated.length){say("Ключевой кадр уже в конце клипа — некуда дублировать");return false}
 animationClip=clip;if(!animationPersist())return false;
 if(JSON.stringify(previousClip)!==JSON.stringify(animationClip))animationPushHistory(previousClip);
 animationSelectedKeys=duplicated;animationRefreshUI();say("Продублировано ключевых кадров: "+duplicated.length+" (+"+shift+" мс)");return true;
}
function animationUpdateTemplateHint(){
 const select=$("animationTemplate"),node=$("animationTemplateHint");if(!select||!node)return;
 const hints={thresholdWave:"Волна порога: плавно «дышит» контрастом с помощью синусоиды.",brightnessBreath:"Дыхание яркости: яркость и порог колеблются в противофазе.",palettePulse:"Пульс палитры: к середине клипа число цветов и контраст уменьшаются.",glitchRhythm:"Глитч-ритм: резкие скачки порога и лёгкий пульс размера ячейки.",scanDrift:"Скан-дрейф: порог и угол паттерна медленно плывут по клипу.",glitchStorm:"Глитч-шторм: серия резких скачков порога и размера ячейки.",zoomPulse:"Пульс ячейки: размер ячейки плавно растёт и возвращается."};
 const text=hints[select.value];
 node.textContent=text?text+" Шаблон заменит текущие дорожки — отмена кнопкой ↶.":"Шаблон заменит текущие дорожки — отмена доступна кнопкой ↶.";
}
function animationSelectedPath(){return $("animationTrack")?.value||"threshold"}
function animationFormatTime(ms){const n=Math.max(0,Number(ms)||0);return String(Math.floor(n/60000)).padStart(2,"0")+":"+((n%60000)/1000).toFixed(1).padStart(4,"0")}
function animationSetStatus(message){const node=$("animationSelectedTrackInfo");if(node)node.textContent=message}
function animationRefreshTrackOptions(){
 const select=$("animationTrack");if(!select)return;
 const prior=select.value,paths=AnimationEngine.listPaths(s);select.innerHTML="";
 paths.forEach(path=>{const option=document.createElement("option");option.value=path;option.textContent=animationTrackLabel(path);select.append(option)});
 select.value=paths.includes(prior)?prior:paths.includes("threshold")?"threshold":paths[0]||"";
 animationRefreshSelectedTrack();
}
function animationRefreshSelectedTrack(){
 const path=animationSelectedPath(),track=animationClip.tracks[path],osc=track?.oscillator;
 $("animationWave").value=osc?.wave||"sine";$("animationAmplitude").value=String(osc?.amount??12);$("animationFrequency").value=String(osc?.frequency??1);
 $("animationOscillator").textContent=osc?"− Убрать осциллятор":"＋ Осциллятор";
 const frames=track?.keyframes?.length||0;
 animationSetStatus(path?animationTrackLabel(path)+" · "+frames+" ключевых кадров"+(osc?" · Temporal Variation включён":""):"Параметры недоступны для анимации.");
}
function animationRenderLanes(){
 const box=$("animationLanes");if(!box)return;box.innerHTML="";
 const selectedKeyIds=new Set(animationSelectedKeys.map(sel=>animationKeyId(sel.path,sel.timeMs)));
 const entries=Object.entries(animationClip.tracks).filter(([,track])=>track.keyframes.length||track.oscillator);
 if(!entries.length){const empty=document.createElement("div");empty.className="animation-empty";empty.textContent="Пока нет дорожек. Нажмите «＋ Ключевой кадр», «⤨ Случайная анимация» или выберите шаблон.";box.append(empty);return}
 for(const [path,track] of entries){
  const row=document.createElement("div");row.className="animation-lane";row.dataset.track=path;
  const name=document.createElement("button");name.type="button";name.className="animation-lane-name"+(path===animationSelectedPath()?" active":"");name.textContent=animationTrackLabel(path);name.title=path;name.onclick=()=>{$("animationTrack").value=path;animationRefreshSelectedTrack();animationRenderLanes()};
  const bar=document.createElement("div");bar.className="animation-lane-track";bar.dataset.trackBar=path;
  track.keyframes.forEach(frame=>{
   const pin=document.createElement("button");pin.type="button";pin.className="animation-key"+(selectedKeyIds.has(animationKeyId(path,frame.timeMs))?" is-selected":"");pin.dataset.time=String(frame.timeMs);pin.style.left=(frame.timeMs/animationClip.durationMs*100)+"%";pin.title=animationFormatTime(frame.timeMs)+" · "+String(frame.value)+" · "+({linear:"Линейный",easeIn:"Ускорение",easeOut:"Замедление",easeInOut:"Плавный",step:"Ступенька"}[frame.easing]||frame.easing);pin.setAttribute("aria-label","Ключевой кадр "+animationFormatTime(frame.timeMs));
   let dragged=false;
   pin.onclick=event=>{
    if(dragged){dragged=false;event.preventDefault();event.stopPropagation();return}
    $("animationTrack").value=path;animationRefreshSelectedTrack();
    if(event.ctrlKey||event.metaKey||event.shiftKey){animationToggleSelectedKey(path,frame.timeMs);animationRenderLanes()}
    else{animationSelectedKeys=[{path,timeMs:frame.timeMs}];$("animationEasing").value=frame.easing||"linear";animationSetTime(frame.timeMs,true);animationRenderLanes()}
    animationUpdateKeyButtons();animationUpdateCurvePreview();
    const focused=document.querySelector('.animation-lane[data-track="'+path+'"] .animation-key.is-selected');if(focused)focused.focus({preventScroll:true});
   };
   pin.addEventListener("pointerdown",event=>{
    if((event.button!==undefined&&event.button!==0)||animationPlaying||animationExporting)return;
    event.preventDefault();event.stopPropagation();
    const alreadySelected=animationSelectedKeys.some(sel=>sel.path===path&&sel.timeMs===frame.timeMs);
    if(!(event.ctrlKey||event.metaKey)&&!alreadySelected){animationSelectedKeys=[{path,timeMs:frame.timeMs}];$("animationEasing").value=frame.easing||"linear";animationUpdateKeyButtons();animationUpdateCurvePreview()}
    const startX=event.clientX,barRect=bar.getBoundingClientRect(),originalTime=frame.timeMs,originalClip=AnimationEngine.normalise(animationClip);let currentTime=originalTime,moved=false,raf=0,pendingClientX=startX;
    const applyDrag=clientX=>{
     if(!barRect.width)return;
     const ratio=clamp((clientX-barRect.left)/barRect.width,0,1);
     const bounded=clamp(Math.round(ratio*animationClip.durationMs/10)*10,0,animationClip.durationMs);
     if(bounded===currentTime)return;
     try{
      let next=AnimationEngine.removeKeyframe(animationClip,path,currentTime);
      next=AnimationEngine.setKeyframe(next,path,bounded,frame.value,frame.easing);
      animationSelectedKeys=animationSelectedKeys.map(sel=>sel.path===path&&sel.timeMs===currentTime?{path,timeMs:bounded}:sel);
      animationClip=next;currentTime=bounded;dragged=true;
      pin.style.left=(bounded/animationClip.durationMs*100)+"%";pin.dataset.time=String(bounded);
      pin.title=animationFormatTime(bounded)+" · "+String(frame.value);pin.setAttribute("aria-label","Ключевой кадр "+animationFormatTime(bounded));
      animationSetStatus(animationTrackLabel(path)+" · ключевой кадр "+animationFormatTime(bounded));
     }catch(error){}
    };
    const move=moveEvent=>{
     const dx=moveEvent.clientX-startX;if(!moved&&Math.abs(dx)<3)return;
     moved=true;pendingClientX=moveEvent.clientX;
     if(raf)return;
     raf=requestAnimationFrame(()=>{raf=0;applyDrag(pendingClientX)});
    };
    const finish=()=>{
     document.removeEventListener("pointermove",move);document.removeEventListener("pointerup",finish);document.removeEventListener("pointercancel",finish);
     if(raf){cancelAnimationFrame(raf);raf=0}
     if(!moved)return;
     applyDrag(pendingClientX);if(animationPersist()){if(JSON.stringify(originalClip)!==JSON.stringify(animationClip))animationPushHistory(originalClip);animationRefreshUI();say("Ключевой кадр перемещён: "+animationFormatTime(currentTime))}
    };
    document.addEventListener("pointermove",move);document.addEventListener("pointerup",finish);document.addEventListener("pointercancel",finish);
   });
   bar.append(pin);
  });
  if(track.oscillator){const mark=document.createElement("span");mark.className="animation-oscillator";mark.title="Temporal Variation";bar.append(mark)}
  const clear=document.createElement("button");clear.type="button";clear.className="animation-lane-clear";clear.textContent="×";clear.title="Очистить дорожку";clear.setAttribute("aria-label","Очистить дорожку: "+animationTrackLabel(path));
  clear.onclick=()=>{if(animationPlaying||animationExporting)return;animationClearTrack(path)};
  row.append(name,bar,clear);box.append(row);
 }
}
function animationClearTrack(path){
 const previousClip=AnimationEngine.normalise(animationClip),tracks={...animationClip.tracks};delete tracks[path];
 animationClip=AnimationEngine.normalise({...animationClip,tracks});
 if(!animationPersist())return;
 if(JSON.stringify(previousClip)!==JSON.stringify(animationClip))animationPushHistory(previousClip);
 animationRefreshUI();say("Дорожка очищена: "+animationTrackLabel(path));
}
function animationResetScrubPreview(){
 if(!animationScrubPreviewed||!animationScrubBase)return;
 s=cloneSettings(animationScrubBase);animationScrubPreviewed=false;animationPreviewFrame=null;sync();render();
}
function animationClearClip(){
 if(animationPlaying||animationExporting)return;
 if(!Object.values(animationClip.tracks).some(track=>track.keyframes.length||track.oscillator)){say("Клип уже пуст");return}
 if(!confirm("Удалить все дорожки, ключевые кадры и осцилляторы?"))return;
 animationResetScrubPreview();
 const previousClip=AnimationEngine.normalise(animationClip);
 animationClip=AnimationEngine.normalise({durationMs:animationClip.durationMs,fps:animationClip.fps,loop:animationClip.loop});
 if(!animationPersist())return;
 if(JSON.stringify(previousClip)!==JSON.stringify(animationClip))animationPushHistory(previousClip);
 animationCurrentMs=0;animationRefreshUI();say("Клип очищен");
}
function animationApplyTemplate(name){
 if(!name||animationPlaying||animationExporting)return false;
 animationResetScrubPreview();
 const base=cloneSettings(animationScrubBase||s),duration=animationClip.durationMs;
 let clip=AnimationEngine.normalise({...animationClip,tracks:{}});
 const setKey=(path,time,value,easing="easeInOut")=>{clip=AnimationEngine.setKeyframe(clip,path,Math.round(clamp(time,0,duration)),value,easing)};
 const setOsc=(path,wave,amount,frequency,phase=0)=>{clip=AnimationEngine.setOscillator(clip,path,{wave,amount,frequency,phase})};
 if(name==="thresholdWave"){
  setOsc("threshold","sine",18,.5);
 }else if(name==="brightnessBreath"){
  setOsc("brightness","sine",18,.5);
  setOsc("threshold","sine",10,.5,Math.PI);
 }else if(name==="palettePulse"){
  const levels=clamp(Math.round(Number(base.levels)||4),2,16),contrast=clamp(Math.round(Number(base.contrast)||100),70,165);
  for(const [time,level,contrastValue] of [[0,levels,contrast],[duration/2,Math.max(2,levels-2),Math.max(60,contrast-20)],[duration,levels,contrast]]){
   setKey("levels",time,level);setKey("contrast",time,contrastValue);
  }
 }else if(name==="glitchRhythm"){
  const threshold=clamp(Math.round(Number(base.threshold)||0),-55,55),scale=clamp(Math.round(Number(base.scale)||5),2,20);
  const hi=clamp(threshold+28,-70,72),lo=clamp(threshold-24,-72,68);
  setKey("threshold",0,threshold,"step");setKey("threshold",duration*.18,hi,"step");setKey("threshold",duration*.24,threshold,"step");
  setKey("threshold",duration*.52,lo,"step");setKey("threshold",duration*.58,threshold,"linear");setKey("threshold",duration,threshold,"linear");
  setKey("scale",0,scale);setKey("scale",duration/2,Math.min(24,scale+3));setKey("scale",duration,scale);
 }else if(name==="scanDrift"){
  const threshold=clamp(Math.round(Number(base.threshold)||0),-80,80),angle=clamp(Math.round(Number(base.patternAngle)||45),0,180);
  setKey("threshold",0,clamp(threshold-22,-80,80),"linear");setKey("threshold",duration,clamp(threshold+22,-80,80),"linear");
  setKey("patternAngle",0,angle,"linear");setKey("patternAngle",duration,angle<=90?angle+90:angle-90,"linear");
 }else if(name==="glitchStorm"){
  const threshold=clamp(Math.round(Number(base.threshold)||0),-55,55),scale=clamp(Math.round(Number(base.scale)||5),2,22);
  for(const [fraction,value] of [[0,threshold-30],[.12,threshold+32],[.2,threshold-18],[.34,threshold+28],[.46,threshold-32],[.58,threshold+20],[.7,threshold-26],[.84,threshold+24],[1,threshold]])setKey("threshold",duration*Number(fraction),Math.round(clamp(value,-72,72)),"step");
  for(const [fraction,value] of [[0,scale],[.25,Math.min(24,scale+4)],[.5,scale],[.75,Math.min(24,scale+3)],[1,scale]])setKey("scale",duration*Number(fraction),value,"linear");
 }else if(name==="zoomPulse"){
  const scale=clamp(Math.round(Number(base.scale)||5),1,20);
  setKey("scale",0,scale);setKey("scale",duration/2,Math.min(24,scale+4));setKey("scale",duration,scale);
 }else return false;
 const previousClip=AnimationEngine.normalise(animationClip);
 animationClip=clip;
 if(!animationPersist())return false;
 if(JSON.stringify(previousClip)!==JSON.stringify(animationClip))animationPushHistory(previousClip);
 animationCurrentMs=0;animationRefreshUI();say("Шаблон движения применён: "+(($("animationTemplate")?.selectedOptions?.[0]?.textContent)||name));
 return true;
}
function animationRefreshUI(){
 if(!$("animationScrub"))return;
 const videoMode=mode==="video";
 $("animationDuration").value=String(animationClip.durationMs/1000);$("animationFps").value=String(animationClip.fps);$("animationLoop").checked=animationClip.loop;
 $("animationScrub").max=String(animationClip.durationMs);$("animationScrub").value=String(animationCurrentMs);
 $("animationTimeLabel").textContent=animationFormatTime(animationCurrentMs);$("animationEndLabel").textContent=animationFormatTime(animationClip.durationMs);
 for(const id of ["animationExportFrames","animationExportGif","animationExportVideo","animationCancelExport"]){const button=$(id);if(button)button.classList.toggle("hidden",videoMode)}
 if(videoMode){
  if($("animationExportStatus")&&!animationExporting)$("animationExportStatus").textContent="Видео-режим: ключевые кадры и Temporal Variation применяются к кадру в текущем времени видео. Экспорт — кнопкой WebM в Video Lab (со звуком).";
  if(!animationPlaying){$("animationPlay").disabled=false;$("animationStop").disabled=true}
 }else if($("animationExportStatus")&&!animationExporting)$("animationExportStatus").textContent="Экспорт выполняется локально в браузере.";
 animationPruneSelection();animationRenderLanes();animationRefreshSelectedTrack();animationUpdateHistoryButtons();animationUpdateKeyButtons();animationUpdateCurvePreview();
}
function animationSetTime(timeMs,apply=true,baseOverride=null){
 animationCurrentMs=Math.max(0,Math.min(animationClip.durationMs,Math.round(Number(timeMs)||0)));
 $("animationScrub").value=String(animationCurrentMs);$("animationTimeLabel").textContent=animationFormatTime(animationCurrentMs);
 if(!apply||!src)return Promise.resolve(false);
 if(mode==="video"){
  const video=$("videoSource");
  if(!video||!video.src||!Number.isFinite(Number(video.duration))||!video.duration)return Promise.resolve(false);
  if(!video.paused)video.pause();
  const target=Math.max(0,Math.min(animationCurrentMs/1000,Math.max(0,video.duration-.001)));
  return new Promise(resolve=>{
   let settled=false;
   const done=ok=>{if(settled)return;settled=true;clearTimeout(timer);video.removeEventListener("seeked",onSeeked);resolve(ok)};
   const onSeeked=()=>{renderVideoFrame().then(()=>done(true)).catch(()=>done(false))};
   const timer=setTimeout(()=>{renderVideoFrame().finally(()=>done(true))},700);
   video.addEventListener("seeked",onSeeked,{once:true});
   try{video.currentTime=target}catch(error){done(false);return}
   if(Math.abs(video.currentTime-target)<.005&&video.readyState>=2)renderVideoFrame().then(()=>done(true)).catch(()=>done(false));
  });
 }
 const base=baseOverride||animationScrubBase||cloneSettings(s);
 s=cloneSettings(AnimationEngine.evaluate(base,animationClip,animationCurrentMs));
 if(!animationPlaying&&!animationExporting&&!baseOverride){animationScrubPreviewed=true;animationPreviewFrame=cloneSettings(s)}
 animationPreviewActive=true;sync();render();animationPreviewActive=false;
 return waitForProcessingPreview().then(()=>true).catch(()=>false);
}
function animationCommitManualEdit(target,persist=false){
 if(!animationScrubPreviewed||animationPlaying||animationExporting||!WORKSPACE_NAMES.includes(mode)||
    !target||target.closest("#animationDock")||!animationPreviewFrame||
    JSON.stringify(s)===JSON.stringify(animationPreviewFrame))return false;
 animationScrubBase=cloneSettings(s);animationScrubPreviewed=false;animationPreviewFrame=null;
 if(persist)saveWorkspaceSettings(mode);
 return true;
}
function animationCaptureBase(){if(!src){say("Сначала откройте изображение");return}animationScrubBase=cloneSettings(s);animationScrubPreviewed=false;animationPreviewFrame=null;animationSetStatus("Базовые настройки текущего рабочего пространства сохранены.");say("База анимации обновлена")}
function animationAddKeyframe(){
 if(!src){say("Сначала откройте изображение");return}
 const path=animationSelectedPath();if(!path)return;
 const value=AnimationEngine.getPath(s,path);if(value===undefined){say("Этот параметр сейчас недоступен");return}
 animationScrubBase=cloneSettings(s);animationScrubPreviewed=false;animationPreviewFrame=null;
 const previousClip=AnimationEngine.normalise(animationClip);
 try{animationClip=AnimationEngine.setKeyframe(animationClip,path,animationCurrentMs,value,$("animationEasing").value)}catch(error){say(error.message||"Не удалось добавить ключевой кадр");return}
 if(!animationPersist())return;
 if(JSON.stringify(previousClip)!==JSON.stringify(animationClip))animationPushHistory(previousClip);
 animationRefreshUI();animationSetStatus(animationTrackLabel(path)+" · ключевой кадр "+animationFormatTime(animationCurrentMs));say("Ключевой кадр сохранён");
}
function animationDeleteKeyframe(){
 const path=animationSelectedPath(),track=animationClip.tracks[path];if(!track?.keyframes?.length){say("На выбранной дорожке нет ключевых кадров");return}
 const nearest=track.keyframes.reduce((best,item)=>Math.abs(item.timeMs-animationCurrentMs)<Math.abs(best.timeMs-animationCurrentMs)?item:best,track.keyframes[0]);
 if(Math.abs(nearest.timeMs-animationCurrentMs)>Math.max(100,animationClip.durationMs*.05)){say("Рядом с курсором нет ключевого кадра");return}
 const previousClip=AnimationEngine.normalise(animationClip);
 animationClip=AnimationEngine.removeKeyframe(animationClip,path,nearest.timeMs);if(!animationPersist())return;
 if(JSON.stringify(previousClip)!==JSON.stringify(animationClip))animationPushHistory(previousClip);
 animationRefreshUI();say("Ключевой кадр удалён");
}
function animationToggleOscillator(){
 const path=animationSelectedPath();if(!path)return;
 const existing=animationClip.tracks[path]?.oscillator;
 if(!existing&&typeof AnimationEngine.getPath(s,path)!=="number"){say("Temporal Variation можно добавить только к числовому параметру");return}
 const previousClip=AnimationEngine.normalise(animationClip);
 try{animationClip=AnimationEngine.setOscillator(animationClip,path,existing?null:{wave:$("animationWave").value,amount:Number($("animationAmplitude").value),frequency:Number($("animationFrequency").value)})}catch(error){say(error.message||"Неверные параметры осциллятора");return}
 if(!animationPersist())return;
 if(JSON.stringify(previousClip)!==JSON.stringify(animationClip))animationPushHistory(previousClip);
 animationRefreshUI();say(existing?"Temporal Variation выключен":"Temporal Variation включён");
}
function animationUpdateOscillator(){
 const path=animationSelectedPath();if(!animationClip.tracks[path]?.oscillator)return;
 const previousClip=AnimationEngine.normalise(animationClip);
 try{animationClip=AnimationEngine.setOscillator(animationClip,path,{wave:$("animationWave").value,amount:Number($("animationAmplitude").value),frequency:Number($("animationFrequency").value)});if(!animationPersist())return;if(JSON.stringify(previousClip)!==JSON.stringify(animationClip))animationPushHistory(previousClip);animationRefreshUI()}catch(error){say(error.message||"Неверные параметры осциллятора")}
}
function animationStopPlayback(restore=true){
 if(animationRaf)cancelAnimationFrame(animationRaf);animationRaf=0;animationPlaying=false;animationFrameBusy=false;
 if(mode==="video"){
  const video=$("videoSource");if(video&&!video.paused)video.pause();
  if(restore){animationScrubBase=cloneSettings(s);animationPreviewActive=false;animationScrubPreviewed=false;animationPreviewFrame=null}
  animationPlayBase=null;animationCurrentMs=videoAnimationTimeMs(video);animationRefreshUI();$("animationPlay").disabled=false;$("animationStop").disabled=true;
  return;
 }
 if(animationPlayBase&&restore){s=cloneSettings(animationPlayBase);animationScrubBase=cloneSettings(animationPlayBase);animationPreviewActive=false;animationScrubPreviewed=false;animationPreviewFrame=null;sync();render()}
 animationPlayBase=null;animationCurrentMs=0;animationRefreshUI();$("animationPlay").disabled=false;$("animationStop").disabled=true;
}
function animationPlay(){
 if(animationPlaying){animationStopPlayback(true);return}
 if(mode==="video"){
  const video=$("videoSource");
  if(!video||!video.src||!video.videoWidth){say("Сначала загрузите видео");return}
  if(!animationHasContent()){say("Сначала добавьте ключевые кадры или Temporal Variation");return}
  animationScrubBase=cloneSettings(s);animationPlayBase=null;animationPlaying=true;
  $("animationPlay").disabled=true;$("animationStop").disabled=false;
  if(video.ended||(Number.isFinite(video.duration)&&video.duration-video.currentTime<.05))video.currentTime=0;
  video.play().then(()=>{if(!videoRaf)videoRaf=requestAnimationFrame(videoLoop);$("videoPlay").textContent="Ⅱ Пауза"}).catch(()=>{animationPlaying=false;$("animationPlay").disabled=false;$("animationStop").disabled=true;say("Не удалось запустить видео")});
  return;
 }
 if(!src){say("Сначала откройте изображение");return}
 const hasContent=animationHasContent();
 if(!hasContent){say("Сначала добавьте ключевые кадры или Temporal Variation");return}
 animationPlayBase=cloneSettings(animationScrubBase||s);animationPlaying=true;animationCurrentMs=0;animationPlayEpoch=performance.now();animationLastFrameAt=0;animationFrameBusy=false;
 $("animationPlay").disabled=true;$("animationStop").disabled=false;
 const tick=now=>{
  if(!animationPlaying)return;
  const interval=1000/animationClip.fps,elapsed=now-animationPlayEpoch;let time=elapsed;
  if(time>=animationClip.durationMs){if(animationClip.loop){animationPlayEpoch+=animationClip.durationMs;time=elapsed%animationClip.durationMs}else{time=animationClip.durationMs;animationSetTime(time,true,animationPlayBase).finally(()=>animationStopPlayback(true));return}}
  if(!animationFrameBusy&&now-animationLastFrameAt>=interval){animationFrameBusy=true;animationLastFrameAt=now;animationSetTime(time,true,animationPlayBase).finally(()=>{animationFrameBusy=false})}
  animationRaf=requestAnimationFrame(tick);
 };
 animationRaf=requestAnimationFrame(tick);say("Воспроизведение анимации");
}
async function animationRenderFrameAt(timeMs,base){
 animationCurrentMs=Math.max(0,Math.min(animationClip.durationMs,Math.round(timeMs)));
 s=cloneSettings(AnimationEngine.evaluate(base,animationClip,animationCurrentMs));
 animationPreviewActive=true;sync();render();animationPreviewActive=false;await waitForProcessingPreview();
 if(!out||!out.width||!out.height)throw Error("Предпросмотр не готов к экспорту");
}
function animationRestoreAfterExport(base){
 s=cloneSettings(base);animationScrubBase=cloneSettings(base);animationCurrentMs=0;animationPreviewActive=false;animationScrubPreviewed=false;animationPreviewFrame=null;animationExporting=false;sync();render();animationRefreshUI();
 $("animationExportFrames").disabled=false;$("animationExportVideo").disabled=false;if($("animationExportGif"))$("animationExportGif").disabled=false;$("animationCancelExport").disabled=true;
}
async function animationExportSequence(){
 if(animationExporting||animationPlaying)return;if(!src){say("Сначала откройте изображение");return}
 if(!Object.values(animationClip.tracks).some(track=>track.keyframes.length||track.oscillator)){say("Добавьте ключевые кадры или Temporal Variation перед экспортом");return}
 const frames=Math.ceil(animationClip.durationMs/1000*animationClip.fps);
 if(frames<2){say("Для последовательности нужно минимум два кадра");return}if(frames>ANIMATION_EXPORT_MAX_FRAMES){say("Слишком много кадров. Максимум 600; уменьшите FPS или длительность.");return}
 const base=cloneSettings(animationScrubBase||s),entries=[];let totalBytes=0,completed=0;
 animationExporting=true;animationCancelRequested=false;$("animationExportFrames").disabled=true;$("animationExportVideo").disabled=true;if($("animationExportGif"))$("animationExportGif").disabled=true;$("animationCancelExport").disabled=false;
 try{
  for(let index=0;index<frames;index++){
   if(animationCancelRequested)break;
   const time=Math.min(animationClip.durationMs-1,Math.round(index*1000/animationClip.fps));await animationRenderFrameAt(time,base);
   const blob=await new Promise(resolve=>out.toBlob(resolve,"image/png"));if(!blob)throw Error("Не удалось получить PNG кадра");
   totalBytes+=blob.size;if(totalBytes>ANIMATION_EXPORT_MAX_BYTES)throw Error("Последовательность превысила лимит 48 МБ. Уменьшите FPS, длительность или размер исходника.");
   entries.push({name:"frame_"+String(index+1).padStart(5,"0")+".png",blob});completed++;
   $("animationProgress").style.width=Math.round(completed/frames*100)+"%";$("animationExportStatus").textContent="PNG · "+completed+" / "+frames;
   await new Promise(resolve=>setTimeout(resolve,0));
  }
  if(!entries.length)throw Error("Экспорт отменён до создания первого кадра");
  const zip=await buildZipArchive(entries);download(zip,slug(srcName)+"-animation-frames.zip");
  $("animationExportStatus").textContent=(animationCancelRequested?"Частичный архив · ":"Готово · ")+completed+" PNG";say((animationCancelRequested?"Частичный PNG Sequence экспортирован":"PNG Sequence экспортирован")+" · "+completed+" кадров");
 }catch(error){$("animationExportStatus").textContent=error.message||"Ошибка экспорта";say(error.message||"Не удалось экспортировать кадры")}
 finally{animationRestoreAfterExport(base);$("animationProgress").style.width="0%"}
}
async function animationExportGif(){
 if(animationExporting||animationPlaying)return;
 if(!src){say("Сначала откройте изображение");return}
 if(!window.TGRMGifEncoder||typeof TGRMGifEncoder.create!=="function"){say("GIF-кодировщик не загружен");return}
 if(!animationHasContent()){say("Добавьте ключевые кадры или Temporal Variation перед экспортом");return}
 const frames=Math.ceil(animationClip.durationMs/1000*animationClip.fps);
 if(frames<2){say("Для GIF нужно минимум два кадра");return}
 if(frames>ANIMATION_GIF_MAX_FRAMES){say("Слишком много кадров для GIF. Максимум 300; уменьшите FPS или длительность.");return}
 if(out.width*out.height*frames>ANIMATION_GIF_MAX_PIXELS){say("GIF слишком большой: уменьшите размер изображения, FPS или длительность.");return}
 const base=cloneSettings(animationScrubBase||s),delayMs=1000/animationClip.fps;
 let writer=null,completed=0;
 animationExporting=true;animationCancelRequested=false;$("animationExportFrames").disabled=true;$("animationExportVideo").disabled=true;if($("animationExportGif"))$("animationExportGif").disabled=true;$("animationCancelExport").disabled=false;
 try{
  for(let index=0;index<frames;index++){
   if(animationCancelRequested)break;
   const time=Math.min(animationClip.durationMs-1,Math.round(index*1000/animationClip.fps));
   await animationRenderFrameAt(time,base);
   if(!writer)writer=TGRMGifEncoder.create({width:out.width,height:out.height,loop:animationClip.loop!==false,delayMs,maxColors:256,maxBytes:ANIMATION_GIF_MAX_BYTES});
   else if(out.width!==writer.width||out.height!==writer.height)throw Error("Размер кадра изменился во время GIF-экспорта");
   const context=out.getContext("2d",{willReadFrequently:true});
   if(!context)throw Error("Не удалось прочитать кадр для GIF");
   writer.addFrame(context.getImageData(0,0,out.width,out.height),{delayMs});
   completed++;
   $("animationProgress").style.width=Math.round(completed/frames*100)+"%";$("animationExportStatus").textContent="GIF · "+completed+" / "+frames+" · "+formatFileSize(writer.bytesWritten);
   if(index%2===1)await new Promise(resolve=>setTimeout(resolve,0));
  }
  if(!writer||!completed)throw Error("Экспорт отменён до создания первого кадра");
  const bytes=writer.finish(),blob=new Blob([bytes],{type:"image/gif"});
  if(!blob.size)throw Error("GIF-файл пуст");
  download(blob,slug(srcName)+"-animation.gif");
  $("animationExportStatus").textContent=(animationCancelRequested?"Частичный GIF · ":"Готово · ")+completed+" кадров · "+formatFileSize(blob.size);say((animationCancelRequested?"Частичный GIF экспортирован":"GIF экспортирован")+" · "+completed+" кадров");
 }catch(error){$("animationExportStatus").textContent=error.message||"Ошибка GIF-экспорта";say(error.message||"Не удалось экспортировать GIF")}
 finally{animationRestoreAfterExport(base);$("animationProgress").style.width="0%"}
}
async function pickOfflineVideoPlan(width,height,fps,{containers=["mp4","webm"]}={}){
 try{
  if(typeof VideoEncoder!=="function"||typeof VideoFrame!=="function")return null;
  const evenWidth=width-(width%2),evenHeight=height-(height%2);if(evenWidth<2||evenHeight<2)return null;
  const hasMp4=!!(window.Mp4Muxer&&Mp4Muxer.Muxer&&Mp4Muxer.ArrayBufferTarget)&&containers.includes("mp4");
  const hasWebm=!!(window.WebMMuxer&&WebMMuxer.Muxer&&WebMMuxer.ArrayBufferTarget)&&containers.includes("webm");
  if(!hasMp4&&!hasWebm)return null;
  const bitrate=Math.round(clamp(evenWidth*evenHeight*fps*.3,1200000,20000000));
  const plans=[];
  if(hasMp4){
   for(const [codec,muxCodec,label] of [["avc1.42001f","avc","MP4 · H.264"],["avc1.4d0028","avc","MP4 · H.264"],["avc1.640033","avc","MP4 · H.264"],["vp09.00.31.08","vp9","MP4 · VP9"],["vp09.00.50.08","vp9","MP4 · VP9"],["av01.0.04M.08","av1","MP4 · AV1"]]){
    plans.push({container:"mp4",codec,muxCodec,mime:"video/mp4",ext:"mp4",label,width:evenWidth,height:evenHeight,bitrate});
   }
  }
  if(hasWebm){
   for(const [codec,muxCodec,label] of [["vp09.00.31.08","V_VP9","WebM · VP9"],["vp09.00.50.08","V_VP9","WebM · VP9"],["vp8","V_VP8","WebM · VP8"]]){
    plans.push({container:"webm",codec,muxCodec,mime:"video/webm",ext:"webm",label,width:evenWidth,height:evenHeight,bitrate});
   }
  }
  for(const plan of plans){
   try{
    const config={codec:plan.codec,width:plan.width,height:plan.height,bitrate:plan.bitrate,framerate:fps,latencyMode:"quality"};
    const support=await VideoEncoder.isConfigSupported(config);
    if(support&&support.supported){plan.config={...config,...(support.config||{})};return plan}
   }catch(error){}
  }
 }catch(error){}
 return null;
}
async function animationExportOfflineVideo(plan,frames){
 if(animationExporting||animationPlaying)return;
 if(!src){say("Сначала откройте изображение");return}
 const base=cloneSettings(animationScrubBase||s),width=plan.width,height=plan.height,fps=animationClip.fps;
 const frameInterval=1000/fps,frameDurationUs=Math.round(1e6/fps),keyInterval=Math.max(1,Math.round(fps*2));
 let encoder=null,frameSurface=null,muxer=null,target=null,finalStatus="",failedText="",completed=0;
 animationExporting=true;animationCancelRequested=false;$("animationExportFrames").disabled=true;$("animationExportVideo").disabled=true;if($("animationExportGif"))$("animationExportGif").disabled=true;$("animationCancelExport").disabled=false;
 $("animationExportStatus").textContent="Подготовка "+plan.label+"…";
 try{
  if(typeof VideoEncoder!=="function"||typeof VideoFrame!=="function")throw Error("WebCodecs VideoEncoder недоступен в этом браузере");
  if(plan.width!==out.width||plan.height!==out.height){frameSurface=document.createElement("canvas");frameSurface.width=plan.width;frameSurface.height=plan.height}
  if(plan.container==="mp4"){
   target=new Mp4Muxer.ArrayBufferTarget();
   muxer=new Mp4Muxer.Muxer({target,video:{codec:plan.muxCodec,width:plan.width,height:plan.height,frameRate:fps},fastStart:"in-memory",firstTimestampBehavior:"offset"});
  }else{
   target=new WebMMuxer.ArrayBufferTarget();
   muxer=new WebMMuxer.Muxer({target,video:{codec:plan.muxCodec,width:plan.width,height:plan.height,frameRate:fps},firstTimestampBehavior:"offset"});
  }
  let encoderError=null,outputBytes=0,sizeExceeded=false;
  encoder=new VideoEncoder({
   output:(chunk,meta)=>{
    outputBytes+=chunk.byteLength||0;
    if(outputBytes>ANIMATION_VIDEO_MAX_BYTES){sizeExceeded=true;animationCancelRequested=true;return}
    try{muxer.addVideoChunk(chunk,meta)}catch(error){encoderError=error}
   },
   error:error=>{encoderError=error}
  });
  encoder.configure(plan.config);
  for(let index=0;index<frames;index++){
   if(animationCancelRequested)break;
   const time=Math.min(animationClip.durationMs-1,Math.round(index*frameInterval));
   await animationRenderFrameAt(time,base);
   if(encoderError)throw encoderError;
   let surface=out;
   if(frameSurface){
    const context=frameSurface.getContext("2d");if(!context)throw Error("Не удалось создать поверхность кадра");
    context.clearRect(0,0,width,height);context.drawImage(out,0,0);surface=frameSurface;
   }
   const frame=new VideoFrame(surface,{timestamp:Math.round(index*frameDurationUs),duration:frameDurationUs});
   try{encoder.encode(frame,{keyFrame:index===0||index%keyInterval===0})}finally{frame.close()}
   completed=index+1;
   $("animationProgress").style.width=Math.round(completed/frames*100)+"%";$("animationExportStatus").textContent=plan.label+" · "+completed+" / "+frames;
   while(encoder.encodeQueueSize>6&&!animationCancelRequested&&!encoderError)await new Promise(resolve=>setTimeout(resolve,4));
  }
  await encoder.flush();
  if(encoderError)throw encoderError;
  if(sizeExceeded)throw Error("Видео превысило лимит 128 МБ. Уменьшите длительность, FPS или размер изображения.");
  if(!completed)throw Error("Экспорт отменён до создания первого кадра");
  if(encoder.state!=="closed")encoder.close();
  muxer.finalize();
  const buffer=target.buffer;
  if(!buffer||buffer.byteLength<32)throw Error("Видеофайл пуст");
  const blob=new Blob([buffer],{type:plan.mime});
  download(blob,slug(srcName)+"-animation."+plan.ext);
  finalStatus=(animationCancelRequested?"Частичное видео · ":"Готово · ")+plan.label+" · "+completed+" кадров · "+formatFileSize(blob.size);
  say((plan.container==="mp4"?"MP4":"WebM")+(animationCancelRequested?" · частичный экспорт":" экспортирован")+" · "+completed+" кадров");
 }catch(error){
  failedText=error?.message||"Не удалось экспортировать видео";$("animationExportStatus").textContent=failedText;say(failedText);
 }finally{
  if(encoder){try{if(encoder.state!=="closed")encoder.close()}catch(error){}}
  if(frameSurface){frameSurface.width=0;frameSurface.height=0}
  animationRestoreAfterExport(base);$("animationProgress").style.width="0%";
  if(finalStatus)$("animationExportStatus").textContent=finalStatus;
  else if(failedText)$("animationExportStatus").textContent=failedText;
 }
}
async function animationExportVideo(){
 if(animationExporting||animationPlaying)return;
 if(!src){say("Сначала откройте изображение");return}
 const frames=Math.ceil(animationClip.durationMs/1000*animationClip.fps);
 if(frames<2||frames>ANIMATION_EXPORT_MAX_FRAMES){say("Количество кадров должно быть от 2 до 600");return}
 const plan=await pickOfflineVideoPlan(out.width,out.height,animationClip.fps);
 if(plan){await animationExportOfflineVideo(plan,frames);return}
 await animationExportRealtimeVideo();
}
async function animationExportRealtimeVideo(){
 if(animationExporting||animationPlaying)return;if(!src){say("Сначала откройте изображение");return}
 if(typeof MediaRecorder==="undefined"||typeof out.captureStream!=="function"){say("Запись видео этим браузером не поддерживается");return}
 const frames=Math.ceil(animationClip.durationMs/1000*animationClip.fps);
 if(frames<2||frames>ANIMATION_EXPORT_MAX_FRAMES){say("Количество кадров должно быть от 2 до 600");return}
 const candidates=["video/mp4;codecs=avc1.42E01E","video/mp4","video/webm;codecs=vp9","video/webm;codecs=vp8","video/webm"],mime=candidates.find(type=>MediaRecorder.isTypeSupported(type));
 if(!mime){say("Браузер не предоставляет поддерживаемый MP4/WebM кодек");return}
 const base=cloneSettings(animationScrubBase||s);let stream=null,recorder=null,chunks=[],videoOutputBytes=0,videoOutputLimit=false;
 animationExporting=true;animationCancelRequested=false;$("animationExportFrames").disabled=true;$("animationExportVideo").disabled=true;if($("animationExportGif"))$("animationExportGif").disabled=true;$("animationCancelExport").disabled=false;
 try{
  stream=out.captureStream(0);const track=stream.getVideoTracks()[0],manualFrames=!!track?.requestFrame;
  if(!manualFrames){stream.getTracks().forEach(item=>item.stop());stream=out.captureStream(animationClip.fps)}
  recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:8000000});
  const stopped=new Promise((resolve,reject)=>{recorder.ondataavailable=event=>{if(event.data&&event.data.size){videoOutputBytes+=event.data.size;if(videoOutputBytes>ANIMATION_VIDEO_MAX_BYTES){videoOutputLimit=true;animationCancelRequested=true;return}chunks.push(event.data)}};recorder.onerror=()=>reject(new Error("Ошибка кодирования видео"));recorder.onstop=resolve});
  recorder.start(250);const frameInterval=1000/animationClip.fps;
  for(let index=0;index<frames;index++){
   if(animationCancelRequested)break;
   const started=performance.now(),time=Math.min(animationClip.durationMs-1,Math.round(index*frameInterval));await animationRenderFrameAt(time,base);
   if(manualFrames)track.requestFrame();const remaining=frameInterval-(performance.now()-started);if(remaining>0)await new Promise(resolve=>setTimeout(resolve,remaining));
   $("animationProgress").style.width=Math.round((index+1)/frames*100)+"%";$("animationExportStatus").textContent="Видео · "+(index+1)+" / "+frames;
  }
  if(recorder.state!=="inactive")recorder.stop();await stopped;if(videoOutputLimit)throw Error("Видео превысило лимит 128 МБ. Уменьшите длительность, FPS или размер изображения.");
  const blob=new Blob(chunks,{type:recorder.mimeType||mime});if(!blob.size)throw Error("Видеофайл пуст");
  const mp4=(recorder.mimeType||mime).toLowerCase().includes("mp4"),extension=mp4?"mp4":"webm";download(blob,slug(srcName)+"-animation."+extension);
  $("animationExportStatus").textContent=(animationCancelRequested?"Частичное видео · ":"Готово · ")+extension.toUpperCase();say((mp4?"MP4":"WebM")+(animationCancelRequested?" · частичный экспорт":" экспортирован"));
 }catch(error){if(recorder&&recorder.state!=="inactive")try{recorder.stop()}catch(stopError){}$("animationExportStatus").textContent=error.message||"Ошибка записи";say(error.message||"Не удалось записать видео")}
 finally{if(stream)stream.getTracks().forEach(track=>track.stop());chunks=[];animationRestoreAfterExport(base);$("animationProgress").style.width="0%"}
}
function initAnimationStudio(){
 if(!$("animationDock")||!AnimationEngine)return;
 animationClip=AnimationEngine.normalise(loadStore(ANIMATION_STORAGE_KEY,animationClip));animationScrubBase=cloneSettings(s);
 $("animationPreviewMode").value=previewBehaviour;animationRefreshTrackOptions();animationRefreshUI();
 $("animationTrack").onchange=()=>{animationRefreshSelectedTrack();animationRenderLanes()};
 $("animationAddKeyframe").onclick=animationAddKeyframe;$("animationDeleteKeyframe").onclick=animationDeleteKeyframe;$("animationCaptureBase").onclick=animationCaptureBase;$("animationOscillator").onclick=animationToggleOscillator;
 $("animationApplyTemplate").onclick=()=>{const select=$("animationTemplate");if(!select?.value){say("Выберите шаблон движения");return}animationApplyTemplate(select.value)};
 $("animationClear").onclick=animationClearClip;
 $("animationUndo").onclick=animationUndo;$("animationRedo").onclick=animationRedo;$("animationRandomize").onclick=animationRandomize;
 $("animationCopyKeys").onclick=animationCopySelectedKeys;$("animationPasteKeys").onclick=animationPasteKeys;$("animationDuplicateKeys").onclick=animationDuplicateSelectedKeys;
 $("animationEasing").onchange=()=>{animationUpdateCurvePreview();if(animationSelectedKeys.length)animationSetSelectedEasing($("animationEasing").value)};
 $("animationCurveCycle").onclick=animationCycleEasing;animationUpdateCurvePreview();
 $("animationTemplate").onchange=animationUpdateTemplateHint;animationUpdateTemplateHint();
 ["animationWave","animationAmplitude","animationFrequency"].forEach(id=>$(id).onchange=animationUpdateOscillator);
 $("animationDuration").oninput=()=>{clearTimeout(animationDurationInputTimer);animationDurationInputTimer=setTimeout(()=>{const raw=Number($("animationDuration").value);if(Number.isFinite(raw)&&raw>=.25&&raw<=60)animationApplyMeta({durationMs:Math.round(raw*1000)},{fromInput:true})},320)};
 $("animationDuration").onchange=()=>{clearTimeout(animationDurationInputTimer);const raw=Number($("animationDuration").value);animationApplyMeta({durationMs:Math.round(clamp(Number.isFinite(raw)?raw:5,.25,60)*1000)})};
 $("animationFps").onchange=()=>animationApplyMeta({fps:clamp(Number($("animationFps").value)||24,1,60)});
 $("animationLoop").onchange=()=>animationApplyMeta({loop:$("animationLoop").checked});
 $("animationScrub").oninput=()=>{const value=Number($("animationScrub").value);animationCurrentMs=value;$("animationTimeLabel").textContent=animationFormatTime(value);if(animationPlaying)return;if(animationScrubRequest)cancelAnimationFrame(animationScrubRequest);animationScrubRequest=requestAnimationFrame(()=>{animationScrubRequest=0;animationSetTime(value,true)})};
 $("animationPlay").onclick=animationPlay;$("animationStop").onclick=()=>animationStopPlayback(true);
 $("animationExportFrames").onclick=animationExportSequence;if($("animationExportGif"))$("animationExportGif").onclick=animationExportGif;$("animationExportVideo").onclick=animationExportVideo;$("animationCancelExport").onclick=()=>{animationCancelRequested=true;$("animationExportStatus").textContent="Остановка после текущего кадра…"};
 $("animationPreviewMode").onchange=()=>{const previous=previewBehaviour,next=$("animationPreviewMode").value;if(!store(PREVIEW_BEHAVIOUR_KEY,next)){previewBehaviour=previous;$("animationPreviewMode").value=previous;say("Не удалось сохранить режим предпросмотра")}else{previewBehaviour=next;say("Предпросмотр: "+previewBehaviour)}};
 document.addEventListener("input",event=>animationCommitManualEdit(event.target,false));
 document.addEventListener("change",event=>animationCommitManualEdit(event.target,true));
 document.addEventListener("click",event=>{
  const target=event.target.closest(".effect-toggle, #neoGlowEnabled, #randomize, #shuffle, #reset, #undo, #redo, #addAlgorithmLayer, #applyLibraryPalette, #useCustomPalette, #deleteLibraryPalette, #shuffleUnlockedPalette, #applyShapeCode, #applyShapePreset");
  if(target)animationCommitManualEdit(target,true);
 });
 $("animationDock").classList.toggle("hidden",!ANIMATION_MODES.includes(mode));
 const animationDockToggle=$("animationDockToggle");
 if(animationDockToggle)animationDockToggle.onclick=()=>{
  const collapsed=$("animationDock").classList.toggle("is-collapsed");
  animationDockToggle.setAttribute("aria-expanded",String(!collapsed));
  animationDockToggle.textContent=collapsed?"▸ Развернуть":"▾ Свернуть";
  animationDockToggle.title=collapsed?"Развернуть Animation Studio":"Свернуть Animation Studio";
 };
 window.__tgrmAnimationStatus=()=>({clip:AnimationEngine.normalise(animationClip),timeMs:animationCurrentMs,playing:animationPlaying,previewBehaviour,undoDepth:animationHistoryPast.length,redoDepth:animationHistoryFuture.length,videoMode:mode==="video",videoTimeMs:mode==="video"?videoAnimationTimeMs($("videoSource")):null});
 window.addEventListener("pagehide",()=>{if(animationRaf)cancelAnimationFrame(animationRaf);animationRaf=0;animationPlaying=false;animationCancelRequested=true;if(previewRenderTimer)clearTimeout(previewRenderTimer);previewRenderTimer=0});
}
function shuffleUnlockedPalette(){
 const key=pal[s.palette]?s.palette:"custom",current=(pal[key]?.c||[]).map(value=>typeof value==="string"?value:"#"+value.map(channel=>Math.round(channel).toString(16).padStart(2,"0")).join(""));
 const locks=Array.isArray(paletteLocks[key])?paletteLocks[key]:[],indices=current.map((value,index)=>index).filter(index=>!locks[index]);
 if(!current.length){say("Нет активной палитры");return}if(!indices.length){say("Все цвета заблокированы");return}
 const shuffled=indices.map(index=>current[index]);
 for(let index=shuffled.length-1;index>0;index--){const swap=Math.floor(Math.random()*(index+1));[shuffled[index],shuffled[swap]]=[shuffled[swap],shuffled[index]]}
 const next=[...current];indices.forEach((index,position)=>next[index]=shuffled[position]);
 if(!persistActivePaletteColors(key,next)){say("Не удалось сохранить палитру");return}
 initPalettes();renderActivePaletteEditor();renderPaletteLibrary();sync();render();say("Перемешаны незаблокированные цвета");
}
async function safeSvgFileCanvas(file,signal){
 const text=await readLimitedText(file,MAX_SHAPE_SVG_BYTES,"SVG-файл больше 500 КБ");if(signal?.aborted)throw new DOMException("Загрузка отменена","AbortError");
 const documentXml=new DOMParser().parseFromString(text,"image/svg+xml"),root=documentXml.documentElement;
 if(documentXml.querySelector("parsererror")||!root||root.localName.toLowerCase()!=="svg")throw Error("Некорректный SVG-документ");
 root.querySelectorAll("script,foreignObject,iframe,object,embed,audio,video").forEach(node=>node.remove());
 for(const node of [root,...root.querySelectorAll("*")])for(const attribute of Array.from(node.attributes||[])){
  const name=attribute.name.toLowerCase(),value=attribute.value.trim();
  if(name.startsWith("on")||name==="src"||name==="formaction"){node.removeAttribute(attribute.name);continue}
  if(name==="href"||name==="xlink:href"){if(!value.startsWith("#"))node.removeAttribute(attribute.name);continue}
  if(/javascript:|https?:|\/\//i.test(value)||(/url\s*\(/i.test(value)&&!/url\(\s*['"]?#[-\w:.]+['"]?\s*\)/i.test(value)))node.removeAttribute(attribute.name);
 }
 root.querySelectorAll("style").forEach(node=>{if(/@import|https?:|url\s*\(\s*['"]?(?!#)/i.test(node.textContent||""))node.remove()});
 const viewBox=(root.getAttribute("viewBox")||"0 0 300 150").trim().split(/[\s,]+/).map(Number);
 if(viewBox.length!==4||!viewBox.every(Number.isFinite)||viewBox[2]<=0||viewBox[3]<=0)throw Error("Некорректный SVG viewBox");
 if(!root.hasAttribute("width"))root.setAttribute("width",String(viewBox[2]));if(!root.hasAttribute("height"))root.setAttribute("height",String(viewBox[3]));
 const serialized=new XMLSerializer().serializeToString(root),blob=new Blob([serialized],{type:"image/svg+xml"}),url=URL.createObjectURL(blob),image=new Image();
 return new Promise((resolve,reject)=>{
  let settled=false,timer=0;const cleanup=()=>{if(settled)return false;settled=true;clearTimeout(timer);image.onload=null;image.onerror=null;signal?.removeEventListener("abort",abort);URL.revokeObjectURL(url);return true};
  const abort=()=>{if(cleanup()){image.src="";reject(new DOMException("Загрузка отменена","AbortError"))}};
  if(signal)signal.addEventListener("abort",abort,{once:true});
  image.onload=()=>{if(!cleanup())return;try{resolve(canvasFromImage(image))}catch(error){reject(error)}};
  image.onerror=()=>{if(cleanup())reject(Error("Не удалось растрировать SVG"))};
  timer=setTimeout(()=>{if(cleanup()){image.src="";reject(Error("SVG не удалось декодировать за отведённое время"))}},imageDecodeTimeoutMs);image.src=url;
 });
}

function normaliseQuickStartState(raw){
 const done=raw&&typeof raw==="object"&&raw.done&&typeof raw.done==="object"?raw.done:{};
 return {dismissed:!!(raw&&raw.dismissed),done:{image:!!done.image,style:!!done.style,export:!!done.export}};
}
function loadQuickStartState(){try{return normaliseQuickStartState(JSON.parse(localStorage.getItem(QUICK_START_STORAGE_KEY)||"null"))}catch(error){return normaliseQuickStartState(null)}}
function persistQuickStartState(){try{const raw=JSON.stringify({version:1,dismissed:!!quickStart.dismissed,done:{...quickStart.done}});localStorage.setItem(QUICK_START_STORAGE_KEY,raw);tgrmQueueIdbWrite(QUICK_START_STORAGE_KEY,raw)}catch(error){}}
function quickStartAllDone(){return !!quickStart&&quickStart.done.image&&quickStart.done.style&&quickStart.done.export}
function quickStartRender(){
 const root=$("quickStart");if(!root||!quickStart)return;
 const steps=["image","style","export"],doneCount=steps.filter(key=>quickStart.done[key]).length,complete=doneCount===steps.length,active=steps.find(key=>!quickStart.done[key]);
 root.classList.toggle("hidden",!!quickStart.dismissed);root.classList.toggle("is-complete",complete);
 steps.forEach((key,index)=>{
  const node=root.querySelector('.quick-step[data-quick-step="'+key+'"]');if(!node)return;
  const done=!!quickStart.done[key];
  node.classList.toggle("is-done",done);node.classList.toggle("is-current",key===active);
  const num=node.querySelector(".quick-step-num");if(num)num.textContent=done?"✓":String(index+1);
 });
 const progress=$("quickStartProgress"),title=$("quickStartTitle");
 if(progress)progress.textContent=doneCount+" / 3";
 if(title)title.textContent=complete?"Готово! Основы освоены":doneCount===0?"3 шага до первого результата":"Осталось шагов: "+(steps.length-doneCount);
}
function quickStartComplete(step){
 if(!quickStart||quickStart.dismissed||!Object.prototype.hasOwnProperty.call(quickStart.done,step)||quickStart.done[step])return;
 quickStart.done[step]=true;persistQuickStartState();quickStartRender();
 if(quickStartAllDone()){
  clearTimeout(quickStartHideTimer);
  quickStartHideTimer=setTimeout(()=>{if(!quickStart||!quickStartAllDone())return;quickStart.dismissed=true;persistQuickStartState();quickStartRender()},2200);
  say("Быстрый старт пройден — можно творить!");
 }
}
function quickStartDismiss(){if(!quickStart)return;clearTimeout(quickStartHideTimer);quickStart.dismissed=true;persistQuickStartState();quickStartRender()}
function quickStartShow(){clearTimeout(quickStartHideTimer);quickStart={dismissed:false,done:{image:false,style:false,export:false}};persistQuickStartState();quickStartRender()}
const HOTKEYS_STORAGE_KEY="tgrmlither-hotkeys-v1";
const HOTKEY_ACTIONS=[
 {id:"openImage",label:"Открыть изображение",group:"Файл",defaults:["Ctrl+KeyO"]},
 {id:"saveProject",label:"Сохранить проект JSON",group:"Файл",defaults:["Ctrl+KeyS"]},
 {id:"exportDialog",label:"Открыть окно экспорта",group:"Файл",defaults:["Ctrl+KeyE"]},
 {id:"commandPalette",label:"Командная палитра",group:"Навигация",defaults:["Ctrl+KeyK"]},
 {id:"undo",label:"Отменить действие",group:"Правка",defaults:["Ctrl+KeyZ"]},
 {id:"redo",label:"Повторить действие",group:"Правка",defaults:["Ctrl+Shift+KeyZ","Ctrl+KeyY"]},
 {id:"toggleOriginal",label:"Оригинал / результат (Редактор)",group:"Редактор",defaults:["KeyV"]},
 {id:"compareToggle",label:"Сравнение до / после (Редактор)",group:"Редактор",defaults:["KeyC"]},
 {id:"prevAlgorithm",label:"Предыдущий алгоритм",group:"Редактор",defaults:["BracketLeft"]},
 {id:"nextAlgorithm",label:"Следующий алгоритм",group:"Редактор",defaults:["BracketRight"]},
 {id:"playAnimation",label:"Воспроизвести / остановить анимацию",group:"Анимация",defaults:["Space"]},
 {id:"exportGif",label:"Скачать GIF из текущей шкалы",group:"Анимация",defaults:["KeyG"]},
 {id:"openHelp",label:"Открыть гид",group:"Справка",defaults:["Shift+Slash"]}
];
const HOTKEY_MODIFIER_CODES=new Set(["ControlLeft","ControlRight","ShiftLeft","ShiftRight","AltLeft","AltRight","MetaLeft","MetaRight","OSLeft","OSRight"]);
const HOTKEY_RESERVED=new Set(["Ctrl+KeyR","Ctrl+KeyW","Ctrl+KeyT","Ctrl+KeyN","Ctrl+KeyL","Ctrl+KeyP","Ctrl+KeyF","Ctrl+KeyD","Ctrl+KeyH","Ctrl+KeyJ","Ctrl+KeyU","Ctrl+KeyI","Ctrl+Shift+KeyW","Ctrl+Shift+KeyT","Ctrl+Shift+KeyN","Ctrl+Shift+KeyQ","F5","F11","F12","Tab","Shift+Tab"]);
let hotkeyBindings=null,hotkeyCaptureId="";
function normaliseHotkeyCombo(value){
 if(typeof value!=="string"||!value.trim())return "";
 const parts=value.split("+").map(part=>part.trim()).filter(Boolean);
 if(!parts.length||parts.length>4)return "";
 const mods=new Set();let code="";
 for(const part of parts){
  if(["Ctrl","Alt","Shift"].includes(part))mods.add(part);
  else if(/^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-2])|BracketLeft|BracketRight|Slash|Backslash|Comma|Period|Semicolon|Quote|Backquote|Minus|Equal|Space|Numpad[0-9]|Arrow(Left|Right|Up|Down))$/.test(part))code=part;
  else return "";
 }
 if(!code)return "";
 return [...["Ctrl","Alt","Shift"].filter(mod=>mods.has(mod)),code].join("+");
}
function isReservedHotkey(combo){return !combo||HOTKEY_RESERVED.has(combo)}
function normaliseHotkeyBindings(raw){
 const out={},used=new Set();
 for(const action of HOTKEY_ACTIONS){
  if(!raw||typeof raw!=="object"||Array.isArray(raw)||!Object.prototype.hasOwnProperty.call(raw,action.id))continue;
  const value=raw[action.id],list=Array.isArray(value)?value:[value],combos=[];
  for(const item of list){
   const combo=normaliseHotkeyCombo(item);if(!combo||isReservedHotkey(combo)||combos.includes(combo)||used.has(combo))continue;
   combos.push(combo);used.add(combo);
  }
  out[action.id]=combos;
 }
 for(const action of HOTKEY_ACTIONS){
  if(Object.prototype.hasOwnProperty.call(out,action.id))continue;
  const combos=[];
  for(const item of action.defaults){
   const combo=normaliseHotkeyCombo(item);if(!combo||isReservedHotkey(combo)||combos.includes(combo)||used.has(combo))continue;
   combos.push(combo);used.add(combo);
  }
  out[action.id]=combos;
 }
 return out;
}
function hotkeyCombos(id){return Array.isArray(hotkeyBindings?.[id])?hotkeyBindings[id]:[]}
function hotkeyTokenLabel(token){
 const labels={BracketLeft:"[",BracketRight:"]",Slash:"/",Backslash:"\\",Comma:",",Period:".",Semicolon:";",Quote:"'",Backquote:"`",Minus:"-",Equal:"=",Space:"Space",ArrowLeft:"←",ArrowRight:"→",ArrowUp:"↑",ArrowDown:"↓"};
 if(labels[token])return labels[token];
 if(/^Key[A-Z]$/.test(token))return token.slice(3);
 if(/^Digit[0-9]$/.test(token))return token.slice(5);
 if(/^Numpad[0-9]$/.test(token))return "Num"+token.slice(6);
 return token;
}
function hotkeyLabel(combo){return combo?combo.split("+").map(hotkeyTokenLabel).join("+"):"Не назначено"}
function hotkeyCombosLabel(id){const combos=hotkeyCombos(id);return combos.length?combos.map(hotkeyLabel).join(" / "):"Не назначено"}
function findHotkeyConflict(combo,excludeId){for(const action of HOTKEY_ACTIONS){if(action.id!==excludeId&&hotkeyCombos(action.id).includes(combo))return action.id}return ""}
function hotkeyActionForCombo(combo){if(!combo)return "";for(const action of HOTKEY_ACTIONS)if(hotkeyCombos(action.id).includes(combo))return action.id;return ""}
function keyCodeFromEvent(e){
 if(e.code)return e.code;
 const key=e.key;
 if(key==="?")return "Slash";
 if(typeof key==="string"&&key.length===1){
  if(/[a-z]/i.test(key))return "Key"+key.toUpperCase();
  if(/[0-9]/.test(key))return "Digit"+key;
  const punctuation={"[":"BracketLeft","]":"BracketRight","/":"Slash"," ":"Space",",":"Comma",".":"Period",";":"Semicolon","'":"Quote","`":"Backquote","-":"Minus","=":"Equal","\\":"Backslash"};
  if(punctuation[key])return punctuation[key];
 }
 const named={Escape:"Escape",Enter:"Enter",Tab:"Tab",Backspace:"Backspace",Delete:"Delete",ArrowLeft:"ArrowLeft",ArrowRight:"ArrowRight",ArrowUp:"ArrowUp",ArrowDown:"ArrowDown"};
 return named[key]||"";
}
function comboFromKeyboardEvent(e){
 const code=keyCodeFromEvent(e);
 if(!code||HOTKEY_MODIFIER_CODES.has(code))return "";
 let shift=!!e.shiftKey;
 if(!e.code&&e.key==="?")shift=true;
 const mods=[];
 if(e.ctrlKey||e.metaKey)mods.push("Ctrl");
 if(e.altKey)mods.push("Alt");
 if(shift)mods.push("Shift");
 return [...mods,code].join("+");
}
function persistHotkeys(){return store(HOTKEYS_STORAGE_KEY,{version:1,bindings:hotkeyBindings})}
function setHotkeyStatus(message,isError=false){const node=$("hotkeyStatus");if(!node)return;node.textContent=message||"";node.classList.toggle("is-error",!!isError)}
function renderHelpHotkeys(){
 const container=$("helpKeys");if(!container)return;container.textContent="";
 for(const action of HOTKEY_ACTIONS){
  const span=document.createElement("span"),combos=hotkeyCombos(action.id);
  if(combos.length){
   combos.forEach((combo,index)=>{
    if(index)span.append(" / ");
    const kbd=document.createElement("kbd");kbd.textContent=hotkeyLabel(combo);span.append(kbd);
   });
   span.append(" "+action.label);
  }else span.textContent=action.label+" — не назначено";
  container.append(span);
 }
 const esc=document.createElement("span"),escKbd=document.createElement("kbd");escKbd.textContent="Esc";esc.append(escKbd," закрыть окно");container.append(esc);
}
function renderHotkeysList(){
 const list=$("hotkeysList");if(!list)return;list.textContent="";
 for(const action of HOTKEY_ACTIONS){
  const row=document.createElement("div");row.className="hotkey-row";
  const label=document.createElement("div");label.className="hotkey-label";label.textContent=action.label;
  const group=document.createElement("small");group.textContent=action.group;label.append(group);
  const button=document.createElement("button");button.type="button";button.className="btn sm hotkey-binding";button.dataset.hotkeyAction=action.id;
  const capturing=hotkeyCaptureId===action.id;button.classList.toggle("is-capturing",capturing);
  button.textContent=capturing?"Нажмите комбинацию…":hotkeyCombosLabel(action.id);button.setAttribute("aria-pressed",String(capturing));
  button.setAttribute("aria-label",capturing?`Ожидание комбинации для «${action.label}». Esc — отмена.`:`Сочетание для «${action.label}»: ${hotkeyCombosLabel(action.id)}. Нажмите, чтобы изменить.`);
  button.onclick=()=>beginHotkeyCapture(action.id);
  row.append(label,button);list.append(row);
 }
}
function focusHotkeyButton(id,preventScroll=false){const button=$("hotkeysList")?.querySelector(`[data-hotkey-action="${id}"]`);if(button)try{button.focus({preventScroll})}catch(error){}}
function beginHotkeyCapture(id){
 const action=HOTKEY_ACTIONS.find(item=>item.id===id);if(!action)return;
 hotkeyCaptureId=id;renderHotkeysList();setHotkeyStatus(`Нажмите новую комбинацию для «${action.label}». Esc — отмена, Backspace — очистить.`);focusHotkeyButton(id,true);
}
function applyHotkeyBinding(id,combos){
 const action=HOTKEY_ACTIONS.find(item=>item.id===id);if(!action)return false;
 const previous=JSON.parse(JSON.stringify(hotkeyBindings));
 hotkeyBindings={...hotkeyBindings,[id]:combos.slice()};
 if(!persistHotkeys()){hotkeyBindings=previous;setHotkeyStatus("Не удалось сохранить раскладку клавиш.",true);return false}
 hotkeyCaptureId="";renderHotkeysList();renderHelpHotkeys();
 setHotkeyStatus(combos.length?`Сохранено: «${action.label}» → ${hotkeyLabel(combos[0])}`:`«${action.label}» очищено.`);
 focusHotkeyButton(id,true);return true;
}
function handleHotkeyCaptureKey(e){
 e.preventDefault();e.stopPropagation();
 if(!hotkeyCaptureId)return;
 const action=HOTKEY_ACTIONS.find(item=>item.id===hotkeyCaptureId);if(!action){hotkeyCaptureId="";return}
 if(e.key==="Escape"&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.shiftKey){
  const id=hotkeyCaptureId;hotkeyCaptureId="";renderHotkeysList();setHotkeyStatus("Переназначение отменено.");focusHotkeyButton(id,true);return;
 }
 if((e.key==="Backspace"||e.key==="Delete")&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.shiftKey){applyHotkeyBinding(action.id,[]);return}
 if(HOTKEY_MODIFIER_CODES.has(e.code))return;
 const combo=comboFromKeyboardEvent(e);if(!combo)return;
 if(isReservedHotkey(combo)){setHotkeyStatus(`Комбинация ${hotkeyLabel(combo)} занята браузером — выберите другую.`,true);return}
 const conflictId=findHotkeyConflict(combo,action.id);
 if(conflictId){const other=HOTKEY_ACTIONS.find(item=>item.id===conflictId);setHotkeyStatus(`Комбинация ${hotkeyLabel(combo)} уже назначена действию «${other?.label||conflictId}». Выберите другую.`,true);return}
 applyHotkeyBinding(action.id,[combo]);
}
function resetHotkeys(){
 if(typeof confirm==="function"&&!confirm("Сбросить все горячие клавиши к значениям по умолчанию?"))return;
 const previous=JSON.parse(JSON.stringify(hotkeyBindings));
 hotkeyBindings=normaliseHotkeyBindings(null);
 if(!persistHotkeys()){hotkeyBindings=previous;setHotkeyStatus("Не удалось сохранить раскладку клавиш.",true);return}
 hotkeyCaptureId="";renderHotkeysList();renderHelpHotkeys();setHotkeyStatus("Горячие клавиши сброшены по умолчанию.");
}
function openHotkeysModal(){
 hotkeyCaptureId="";$("hotkeysModal")?.classList.remove("hidden");renderHotkeysList();setHotkeyStatus("Выберите действие и нажмите на его сочетание, чтобы переназначить.");
 try{$("hotkeysClose")?.focus({preventScroll:true})}catch(error){}
}
function closeHotkeysModal(){hotkeyCaptureId="";$("hotkeysModal")?.classList.add("hidden")}
function initHotkeys(){
 const stored=loadStore(HOTKEYS_STORAGE_KEY,null);
 const source=stored&&typeof stored==="object"&&!Array.isArray(stored)?(stored.bindings&&typeof stored.bindings==="object"&&!Array.isArray(stored.bindings)?stored.bindings:stored):null;
 hotkeyBindings=normaliseHotkeyBindings(source);renderHelpHotkeys();renderHotkeysList();
 const bind=(id,fn)=>{const node=$(id);if(node)node.onclick=fn};
 bind("helpHotkeys",()=>{closeHelpModal();openHotkeysModal()});
 bind("hotkeysClose",closeHotkeysModal);bind("hotkeysDone",closeHotkeysModal);bind("hotkeysReset",resetHotkeys);
 $("hotkeysModal")?.addEventListener("click",event=>{if(event.target===$("hotkeysModal"))closeHotkeysModal()});
}
const LAST_SEEN_VERSION_KEY="tgrmlither-last-seen-version";
const TOUR_STEP_SETS={
 editor:[
  {selector:"#canvaswrap",title:"Холст и результат",text:"Здесь появляется обработанный кадр. Демо уже открыто — нажмите «Загрузить», перетащите файл или вставьте изображение из буфера (Ctrl+V)."},
  {selector:"#algorithm",title:"Алгоритм и подсказка",text:"71 режим: диффузии, ordered (Bayer, Blue Noise 64×64), паттерны, глитч и специальные. Под списком — простое объяснение активного режима; поиск и ★ держат любимые под рукой."},
  {selector:"#creativeActions",title:"Случайный стиль и настройки",text:"«⤨ Случайный стиль» подбирает алгоритм, палитру и эффекты, «Случайные настройки» меняют параметры. Замки эффектов сохраняют то, что уже нравится."},
  {selector:"#advancedToggle",title:"Дополнительно",text:"Здесь параметры каждого эффекта, OKLab и линейная диффузия, печать в точных миллиметрах и вышивка. Основные настройки остаются в инспекторе справа."},
  {selector:"#animationDock",title:"Animation Studio",text:"Ключевые кадры, шаблоны движения, «⤨ Случайная анимация» и встроенный гайд «Как работает анимация? 3 шага». Space запускает и останавливает воспроизведение."},
  {selector:"#topExport",title:"Экспорт",text:"PNG, JPEG, WebP, SVG, PDF/печать, вышивка, GIF, ZIP кадров и MP4/WebM. Ctrl+E открывает окно экспорта, а Ctrl+K — командную палитру."}
 ],
 presets:[
  {selector:"#presetSearch",title:"Поиск по образам",text:"Ищите пресеты по стилю, тегу или названию. Рядом — категории, сохранение своего пресета и обмен JSON."},
  {selector:"#presetCategories",title:"Категории",text:"Дизеринг, ретро, глитч, принт, цвет и ASCII помогают быстро сузить выбор."},
  {selector:"#presetGrid",title:"24 кураторских пресета",text:"Клик по карточке применяет образ и открывает его в Редакторе — дальше можно донастроить алгоритм, палитру и эффекты."},
  {selector:"#savePresetLibrary",title:"Свой пресет",text:"Сохраните текущие настройки в библиотеку, чтобы вернуться к ним позже или поделиться JSON."}
 ],
 shape:[
  {selector:"#canvaswrap",title:"Shape Lab",text:"Холст показывает узор из фигур: результат обновляется сразу при изменении полос, форм и распределения."},
  {selector:"#shapeControl",title:"Shape Shifter",text:"Четыре тональные полосы, формы, цвета, поворот, импорт SVG-контура и обмен кодами TGRMSHAPE1."},
  {selector:"#topExport",title:"Экспорт",text:"Сохраните результат в PNG/JPEG/WebP/SVG, проект или анимированный GIF."}
 ],
 script:[
  {selector:"#canvaswrap",title:"Script Slayer",text:"Изображение собирается из символов выбранного набора; холст обновляется сразу."},
  {selector:"#asciiControl",title:"Набор и глубина",text:"48 наборов символов, свои символы, глубина, размер ячейки, цвет, Neo Glow и прозрачный фон."},
  {selector:"#topExport",title:"Экспорт",text:"Скачайте TXT, PNG/WebP или запишите ASCII-анимацию в WebM."}
 ],
 batch:[
  {selector:"#batchDrop",title:"Пакетная обработка",text:"Перетащите до 500 изображений или выберите файлы — все обработаются текущими настройками локально."},
  {selector:"#batchConcurrency",title:"Параллельность и формат",text:"PNG/JPEG/WebP, качество, масштаб, префикс/суффикс имён и 1/2/4 параллельных задачи с сохранением порядка."},
  {selector:"#batchReport",title:"ZIP и отчёт",text:"Скачайте все результаты одним ZIP или текстовый отчёт TXT с итогами и причинами ошибок по каждому файлу."}
 ],
 video:[
  {selector:"#videoOpen",title:"Открыть видео",text:"Загрузите MP4/WebM/MOV — обработка ограничена 2,4 Мп на кадр и идёт локально в браузере."},
  {selector:"#videoStage",title:"Кадр за кадром",text:"Таймлайн, перемотка и живой предпросмотр работают через Worker или основной поток."},
  {selector:"#videoExportOffline",title:"Offline-экспорт со звуком",text:"«↓ MP4/WebM» рендерит кадры по фиксированному FPS через WebCodecs и добавляет звук AAC/Opus, когда доступен AudioEncoder."},
  {selector:"#animationDock",title:"Animation Studio в видео",text:"Ключевые кадры, кривые и осцилляторы применяются к кадрам по времени видео; «↓ GIF» сохраняет короткий клип."}
 ],
 live:[
  {selector:"#liveStart",title:"Включить камеру",text:"Разрешение запрашивается только по нажатию; поток обрабатывается локально и никуда не отправляется."},
  {selector:"#liveStage",title:"Живой дизеринг",text:"Меняйте алгоритм, палитру и эффекты справа — изменения применяются к потоку сразу; доступны зеркало, снимок в Редактор, WebM и GIF."},
  {selector:"#liveHint",title:"FPS и адаптивное качество",text:"Бейдж в строке состояния показывает реальный FPS и размер обработки. При просадке ниже 15 fps качество снижается автоматически (100/75/55/40/28%), при 21+ fps возвращается."}
 ]
};
let tourSteps=TOUR_STEP_SETS.editor,tourMode="editor",tourState=null,tourRestore=null,tourLastFocus=null;
function tourStatus(){
 const step=tourState?tourSteps[tourState.index]:null;
 return {active:!!tourState,step:tourState?tourState.index+1:0,total:tourSteps.length,mode:tourMode,title:step?.title||"",selector:step?.selector||""};
}
function tourPosition(){
 if(!tourState)return;
 const step=tourSteps[tourState.index],spot=$("tourSpot"),card=$("tourCard");if(!step||!spot||!card)return;
 const vw=window.innerWidth,vh=window.innerHeight,target=document.querySelector(step.selector),rect=target?target.getBoundingClientRect():null;
 const visible=!!rect&&rect.width>2&&rect.height>2&&rect.bottom>0&&rect.top<vh&&rect.right>0&&rect.left<vw;
 if(!visible){spot.style.display="none";card.style.left=Math.max(12,Math.round((vw-card.offsetWidth)/2))+"px";card.style.top=Math.max(12,Math.round((vh-card.offsetHeight)/2))+"px";return}
 const pad=8,x=Math.max(4,rect.left-pad),y=Math.max(4,rect.top-pad),w=Math.min(vw-8,rect.width+pad*2),h=Math.min(vh-8,rect.height+pad*2);
 spot.style.display="block";spot.style.left=x+"px";spot.style.top=y+"px";spot.style.width=w+"px";spot.style.height=h+"px";
 const cw=card.offsetWidth,ch=card.offsetHeight,gap=14;
 let left=Math.min(vw-cw-12,Math.max(12,Math.round(x+w/2-cw/2))),top=Math.round(y+h+gap);
 if(top+ch>vh-12)top=Math.round(y-ch-gap);
 if(top<12)top=Math.max(12,Math.min(vh-ch-12,Math.round(y+gap)));
 card.style.left=left+"px";card.style.top=top+"px";
}
function tourSetStep(index){
 if(!tourState)return;
 const next=Math.max(0,Math.min(tourSteps.length-1,index));tourState.index=next;
 const step=tourSteps[next];
 $("tourProgress").textContent="Шаг "+(next+1)+" / "+tourSteps.length;$("tourTitle").textContent=step.title;$("tourText").textContent=step.text;
 $("tourPrev").disabled=next===0;$("tourNext").textContent=next===tourSteps.length-1?"Готово ✓":"Далее →";
 const target=document.querySelector(step.selector);if(target)try{target.scrollIntoView({block:"center",inline:"nearest",behavior:"auto"})}catch(error){}
 tourPosition();requestAnimationFrame(tourPosition);
 const nextButton=$("tourNext");try{nextButton.focus({preventScroll:true})}catch(error){}
}
function startTour(){
 if(tourState)return;
 closeHelpModal();closeWhatsNew();closeHotkeysModal();
 tourMode=Object.prototype.hasOwnProperty.call(TOUR_STEP_SETS,mode)?mode:"editor";tourSteps=TOUR_STEP_SETS[tourMode];
 const usesAnimationDock=tourSteps.some(step=>step.selector==="#animationDock");
 const dock=$("animationDock"),help=$("animationHelp"),toggle=$("animationDockToggle");
 tourRestore={animated:usesAnimationDock,collapsed:usesAnimationDock&&!!dock?.classList.contains("is-collapsed"),helpOpen:usesAnimationDock&&!!help?.open};
 if(usesAnimationDock&&tourRestore.collapsed&&toggle)toggle.click();
 if(usesAnimationDock&&help)help.open=true;
 const active=document.activeElement;tourLastFocus=active&&active!==document.body&&!active.closest?.("#helpModal,#whatsNewModal,#hotkeysModal")?active:($("helpBtn")||null);
 tourState={index:-1};$("tourOverlay").classList.remove("hidden");tourSetStep(0);
}
function tourClose(){
 if(!tourState)return;
 $("tourOverlay").classList.add("hidden");tourState=null;
 const dock=$("animationDock"),toggle=$("animationDockToggle"),help=$("animationHelp");
 if(tourRestore&&tourRestore.animated){if(tourRestore.collapsed&&dock&&!dock.classList.contains("is-collapsed")&&toggle)toggle.click();if(help)help.open=tourRestore.helpOpen}
 tourRestore=null;
 if(tourLastFocus&&document.contains(tourLastFocus))try{tourLastFocus.focus({preventScroll:true})}catch(error){}
 tourLastFocus=null;
}

let whatsNewUnseen=false;
function updateHelpNewsBadge(){
 const button=$("helpBtn");if(!button)return;
 button.classList.toggle("has-news",!!whatsNewUnseen);
 button.title=whatsNewUnseen?"Гид, тур и «Что нового» — есть обновления":"Гид, горячие клавиши и быстрый старт";
 button.setAttribute("aria-label",whatsNewUnseen?"Гид, горячие клавиши, тур и новости — есть что нового":"Гид, горячие клавиши и быстрый старт");
}
function markWhatsNewSeen(){
 whatsNewUnseen=false;try{localStorage.setItem(LAST_SEEN_VERSION_KEY,APP_VERSION)}catch(error){}
 updateHelpNewsBadge();
}
function openWhatsNew(){markWhatsNewSeen();$("whatsNewModal")?.classList.remove("hidden");try{$("whatsNewClose")?.focus({preventScroll:true})}catch(error){}}
function closeWhatsNew(){$("whatsNewModal")?.classList.add("hidden")}
function initWhatsNewAndTour(){
 const bind=(id,fn)=>{const node=$(id);if(node)node.onclick=fn};
 bind("helpTour",()=>{closeHelpModal();startTour()});
 bind("helpWhatsNew",()=>{closeHelpModal();openWhatsNew()});
 bind("whatsNewClose",closeWhatsNew);bind("whatsNewDone",closeWhatsNew);
 bind("whatsNewTour",()=>{closeWhatsNew();startTour()});
 bind("tourSkip",tourClose);
 bind("tourPrev",()=>{if(tourState)tourSetStep(tourState.index-1)});
 bind("tourNext",()=>{if(!tourState)return;if(tourState.index>=tourSteps.length-1)tourClose();else tourSetStep(tourState.index+1)});
 $("whatsNewModal")?.addEventListener("click",event=>{if(event.target===$("whatsNewModal"))closeWhatsNew()});
 window.addEventListener("resize",()=>{if(tourState)tourPosition()});
 window.addEventListener("scroll",()=>{if(tourState)tourPosition()},true);
 let seen="";
 try{seen=localStorage.getItem(LAST_SEEN_VERSION_KEY)||""}catch(error){}
 const returning=seen?seen!==APP_VERSION:HAD_PRIOR_PROFILE;
 whatsNewUnseen=returning;
 if(!returning){try{localStorage.setItem(LAST_SEEN_VERSION_KEY,APP_VERSION)}catch(error){}}
 updateHelpNewsBadge();
 if(returning)setTimeout(()=>{
  if(tourState||!$("whatsNewModal")?.classList.contains("hidden")||!$("helpModal")?.classList.contains("hidden")||!$("modal")?.classList.contains("hidden")||!$("exportModal")?.classList.contains("hidden"))return;
  openWhatsNew();
 },650);
}
function initQuickStart(){
 if(!$("quickStart"))return;
 quickStart=loadQuickStartState();
 $("quickOpenImage").onclick=openImage;
 $("quickRandomize").onclick=()=>$("randomize").click();
 $("quickExport").onclick=openExportModal;
 $("quickStartDismiss").onclick=quickStartDismiss;
 $("helpQuickStart").onclick=()=>{closeHelpModal();quickStartShow()};
 quickStartRender();
}
const EFFECT_LABELS={scanlines:"CRT scanlines",glow:"Soft glow",chromatic:"Chromatic shift",vignette:"Vignette",noise:"Film grain",epsilon:"Epsilon Glow",jpeg:"JPEG Glitch",lick:"Lick · painterly",stress:"Stress Relief",modlines:"Modulation Lines",ripple:"Ripple distortion",crtBend:"CRT Bend"};
const WORKSPACE_COMMANDS=[["editor","Редактор","Дизеринг, палитры и эффекты","▣"],["presets","Пресеты","Готовые стили","◈"],["shape","Shape Lab","Узоры из фигур","◆"],["script","Script Slayer","ASCII-графика","A"],["batch","Пакетно","Обработка нескольких файлов","▤"],["video","Видео","Video Lab и запись","▶"],["live","Камера","Live Camera","◉"]];
function applyAlgorithmChoice(key){
 if(key==="shape"){setMode("shape");return}
 if(key==="ascii"){setMode("script");return}
 if(!ALGORITHM_VALUES.has(key))return;
 if(!["editor","batch","video","live"].includes(mode))setMode("editor");
 s.algorithm=key;if(WORKSPACE_NAMES.includes(mode))saveWorkspaceSettings(mode);
 renderAlgorithmOptions();sync();render();say("Алгоритм: "+(labels[key]||key));
}
function applyPaletteChoice(key){
 if(!Object.prototype.hasOwnProperty.call(pal,key))return;
 s.palette=key;sync();renderActivePaletteEditor();render();if(WORKSPACE_NAMES.includes(mode))saveWorkspaceSettings(mode);
 say("Палитра: "+((pal[key]||{}).name||key));
}
function buildCommandItems(){
 const items=[];
 const add=(group,label,hint,glyph,keywords,run)=>items.push({group,label,hint,glyph,keywords:keywords||"",search:(group+" "+label+" "+hint+" "+(keywords||"")).toLocaleLowerCase(),run});
 add("Действия","Загрузить изображение",hotkeyCombosLabel("openImage"),"▣","open image upload file загрузить файл открыть",()=>openImage());
 add("Действия","Открыть окно экспорта",hotkeyCombosLabel("exportDialog"),"↓","export save download экспорт скачать",()=>openExportModal());
 add("Действия","Сохранить проект JSON",hotkeyCombosLabel("saveProject"),"↓","project save json проект сохранить",()=>project());
 add("Действия","Случайный стиль","Алгоритм, палитра и эффекты","⤨","random style случайный стиль рандом",()=>$("randomize").click());
 add("Действия","Случайные настройки","Параметры и интенсивность эффектов","⇄","shuffle random settings случайные настройки",()=>$("shuffle").click());
 add("Действия","Скопировать ссылку на стиль","Только настройки, без изображения","↗","share link recipe ссылка поделиться рецепт",()=>shareRecipeLink());
 add("Действия","Сравнить до / после","Горячая клавиша "+hotkeyCombosLabel("compareToggle"),"↔","compare before after сравнение до после",()=>{if(mode!=="editor")setMode("editor");$("compareToggle").click()});
 add("Действия","Показать оригинал","Горячая клавиша "+hotkeyCombosLabel("toggleOriginal"),"◉","original before оригинал",()=>{if(mode!=="editor")setMode("editor");$("toggleOriginal").click()});
 add("Действия","Скачать автономный HTML","Офлайн-файл одним документом","↓","offline standalone html офлайн автономный",()=>saveStandalone());
 add("Действия","Показать быстрый старт","3 шага до первого результата","★","quickstart onboarding старт обучение быстрый старт",()=>quickStartShow());
 add("Действия","Случайная анимация","Шаблон, длительность, FPS и параметры","⤨","random animation анимация случайные настройки",()=>{if(!ANIMATION_MODES.includes(mode))setMode("editor");animationRandomize()});
 add("Действия","Как работает анимация","3 шага и подсказки","?","animation help анимация помощь как работает",()=>openAnimationHelp());
 add("Действия","Интерактивный тур","Пошаговая экскурсия по текущему пространству","◎","tour тур экскурсия обучение подсказки",()=>startTour());
 add("Действия","Что нового","Изменения последних версий","✦","whats new что нового обновления changelog",()=>openWhatsNew());
 add("Действия","Настроить горячие клавиши","Переназначить сочетания","⌨","hotkeys keyboard клавиши настройка переназначить",()=>openHotkeysModal());
 add("Действия","Гид и горячие клавиши","Справка по студии","?","help guide гид справка клавиши",()=>openHelpModal());
 for(const [key,label,hint,glyph] of WORKSPACE_COMMANDS)add("Рабочие пространства",label,hint,glyph,key+" workspace пространство",()=>{setMode(key);say("Пространство: "+label)});
 for(const p of [...presets,...custom]){
  if(!p||typeof p.name!=="string"||!p.c||typeof p.c!=="object")continue;
  add("Пресеты",p.name,p.desc||p.tag||"Пресет","◈",(p.tag||"")+" preset пресет стиль",()=>applyPreset(p));
 }
 for(const key of Object.keys(labels)){
  if(key==="shape"||key==="ascii")continue;
  const family=algorithmFamily(key),hint=family==="ordered"?"ordered":family==="pattern"?"паттерн":family==="glitch"?"глитч":family==="special"?"специальный":family==="pixel"?"pixel":"диффузия";
  const glyph=key.startsWith("glitch_")?"G":key.startsWith("special_")?"S":family==="ordered"?"#":"·";
  add("Алгоритмы",labels[key]||key,hint,glyph,key+" algorithm алгоритм "+family,()=>applyAlgorithmChoice(key));
 }
 for(const [key,entry] of Object.entries(pal))add("Палитры",entry.name||key,"Палитра · "+(entry.c?.length||0)+" цв.","◐",key+" palette палитра цвета",()=>applyPaletteChoice(key));
 const scope=effectScopeForMode();
 if(scope){
  const panel=$(scope==="editor"?"generalEffectsControl":scope+"EffectsControl");
  if(panel)for(const key of EFFECT_KEYS){
   const label=EFFECT_LABELS[key]||key,toggle=panel.querySelector('.effect-toggle[data-effect="'+key+'"]');
   if(!toggle)continue;
   const enabled=toggle.getAttribute("aria-checked")==="true";
   add("Эффекты",(enabled?"Выключить эффект: ":"Включить эффект: ")+label,enabled?"сейчас включён":"сейчас выключен","✦",key+" effect эффект "+label,()=>{
    if(mode!==scope)setMode(scope);
    const target=$(scope==="editor"?"generalEffectsControl":scope+"EffectsControl")?.querySelector('.effect-toggle[data-effect="'+key+'"]');
    if(target)target.click();
   });
  }
 }
 return items;
}
function renderCommandPalette(){
 const input=$("commandInput"),box=$("commandResults");if(!input||!box)return;
 const query=(input.value||"").trim().toLocaleLowerCase(),terms=query?query.split(/\s+/):[];
 let matches=commandItems.filter(item=>terms.every(term=>item.search.includes(term)));
 if(query)matches=[...matches].sort((a,b)=>{const ap=a.label.toLocaleLowerCase().startsWith(query)?0:1,bp=b.label.toLocaleLowerCase().startsWith(query)?0:1;return ap-bp});
 commandFiltered=matches.slice(0,120);
 if(commandActive>=commandFiltered.length)commandActive=Math.max(0,commandFiltered.length-1);
 box.innerHTML="";
 if(!commandFiltered.length){const empty=document.createElement("div");empty.className="command-empty";empty.textContent="Ничего не найдено. Попробуйте «экспорт», «Halftone» или «палитра».";box.append(empty);input.removeAttribute("aria-activedescendant");return}
 let activeGroup=null,groupNode=null;
 commandFiltered.forEach((item,index)=>{
  if(item.group!==activeGroup){
   activeGroup=item.group;groupNode=document.createElement("div");groupNode.className="command-group";groupNode.setAttribute("role","group");groupNode.setAttribute("aria-label",item.group);
   const title=document.createElement("div");title.className="command-group-label";title.setAttribute("aria-hidden","true");title.textContent=item.group;groupNode.append(title);box.append(groupNode);
  }
  const option=document.createElement("div");option.id="command-option-"+index;option.className="command-option";option.setAttribute("role","option");option.setAttribute("aria-selected","false");option.dataset.index=String(index);
  const glyph=document.createElement("span");glyph.className="command-glyph";glyph.setAttribute("aria-hidden","true");glyph.textContent=item.glyph||"•";
  const label=document.createElement("span");label.className="command-label";label.textContent=item.label;
  const hint=document.createElement("span");hint.className="command-hint";hint.textContent=item.hint||"";
  option.append(glyph,label,hint);
  option.addEventListener("mousemove",()=>{const value=Number(option.dataset.index);if(value!==commandActive){commandActive=value;updateCommandActive()}});
  option.addEventListener("click",()=>runCommandItem(item));
  groupNode.append(option);
 });
 updateCommandActive();
}
function updateCommandActive(){
 const box=$("commandResults"),input=$("commandInput");if(!box)return;
 box.querySelectorAll(".command-option").forEach(option=>{
  const active=Number(option.dataset.index)===commandActive;
  option.classList.toggle("is-active",active);option.setAttribute("aria-selected",String(active));
  if(active&&typeof option.scrollIntoView==="function")option.scrollIntoView({block:"nearest"});
 });
 const active=$("command-option-"+commandActive);
 if(active&&input)input.setAttribute("aria-activedescendant",active.id);else if(input)input.removeAttribute("aria-activedescendant");
}
function openCommandPalette(){
 const modal=$("commandModal"),input=$("commandInput");if(!modal||!input)return;
 if(modal.classList.contains("hidden"))commandPrevFocus=document.activeElement&&document.activeElement!==document.body?document.activeElement:null;
 commandItems=buildCommandItems();commandActive=0;input.value="";modal.classList.remove("hidden");input.setAttribute("aria-expanded","true");
 renderCommandPalette();input.focus({preventScroll:true});try{input.setSelectionRange(0,0)}catch(error){}
}
function closeCommandPalette({restoreFocus=true}={}){
 const modal=$("commandModal"),input=$("commandInput");if(!modal||modal.classList.contains("hidden"))return;
 modal.classList.add("hidden");if(input)input.setAttribute("aria-expanded","false");
 if(restoreFocus&&commandPrevFocus&&document.contains(commandPrevFocus)){try{commandPrevFocus.focus({preventScroll:true})}catch(error){}}
 commandPrevFocus=null;
}
function toggleCommandPalette(){const modal=$("commandModal");if(!modal)return;if(modal.classList.contains("hidden"))openCommandPalette();else closeCommandPalette()}
function runCommandItem(item){if(!item)return;closeCommandPalette({restoreFocus:false});try{item.run()}catch(error){say(error?.message||"Не удалось выполнить команду")}}
function bytesToBase64Url(bytes){let binary="";const chunk=0x8000;for(let i=0;i<bytes.length;i+=chunk)binary+=String.fromCharCode.apply(null,bytes.subarray(i,i+chunk));return btoa(binary).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"")}
function base64UrlToBytes(text){const normalized=String(text||"").replace(/-/g,"+").replace(/_/g,"/");const padded=normalized+"=".repeat((4-normalized.length%4)%4);const binary=atob(padded);const bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);return bytes}
async function streamCompressBytes(bytes,compress=true){
 const Ctor=compress?(typeof CompressionStream==="function"?CompressionStream:null):(typeof DecompressionStream==="function"?DecompressionStream:null);
 if(!Ctor)return null;
 try{const stream=new Blob([bytes]).stream().pipeThrough(new Ctor("deflate-raw"));return new Uint8Array(await new Response(stream).arrayBuffer())}catch(error){return null}
}
async function encodeRecipeCode(){
 const workspace=WORKSPACE_NAMES.includes(mode)?mode:"editor";
 const settings=cloneSettings(animationScrubPreviewed&&animationScrubBase?animationScrubBase:s);
 const activePalette=pal[settings.palette];
 if(activePalette&&String(settings.palette).startsWith("lib_")){
  const colors=activePalette.c.map(v=>typeof v==="string"?v:"#"+v.map(n=>Math.round(n).toString(16).padStart(2,"0")).join("")).filter(v=>/^#[0-9a-f]{6}$/i.test(v)).slice(0,16);
  if(colors.length>=2){settings.palette="custom";settings.customColors=colors.map(c=>c.toLowerCase())}
 }
 const title=(labels[settings.algorithm]||settings.algorithm)+" · "+((pal[settings.palette]||activePalette||{}).name||settings.palette);
 const bytes=new TextEncoder().encode(JSON.stringify({v:1,w:workspace,s:settings,t:String(title).slice(0,80)}));
 const compressed=await streamCompressBytes(bytes,true);
 return compressed?"z."+bytesToBase64Url(compressed):"j."+bytesToBase64Url(bytes);
}
async function decodeRecipeCode(code){
 if(typeof code!=="string"||code.length<4||code.length>MAX_RECIPE_CODE_LENGTH)return null;
 const prefix=code.slice(0,2),payload=code.slice(2);
 if(prefix!=="z."&&prefix!=="j.")return null;
 let bytes;try{bytes=base64UrlToBytes(payload)}catch(error){return null}
 if(!bytes.length)return null;
 if(prefix==="z."){const inflated=await streamCompressBytes(bytes,false);if(!inflated)return null;bytes=inflated}
 let doc;try{doc=JSON.parse(new TextDecoder().decode(bytes))}catch(error){return null}
 if(!doc||typeof doc!=="object"||doc.v!==1||!doc.s||typeof doc.s!=="object"||Array.isArray(doc.s))return null;
 const settings=cloneSettings(doc.s);
 const workspace=WORKSPACE_NAMES.includes(doc.w)?doc.w:settings.algorithm==="ascii"?"script":settings.algorithm==="shape"?"shape":"editor";
 return {workspace,settings,title:typeof doc.t==="string"?doc.t.slice(0,80):""};
}
async function buildRecipeLink(){return location.href.split("#")[0]+RECIPE_HASH_PREFIX+await encodeRecipeCode()}
async function shareRecipeLink(){
 try{
  const link=await buildRecipeLink();
  if(link.length>12000){say("Ссылка со стилем слишком длинная");return ""}
  let copied=false;
  try{if(navigator.clipboard&&typeof navigator.clipboard.writeText==="function"){await navigator.clipboard.writeText(link);copied=true}}catch(error){}
  if(!copied)try{const area=document.createElement("textarea");area.value=link;area.setAttribute("readonly","");area.style.position="fixed";area.style.left="-9999px";document.body.append(area);area.select();copied=document.execCommand("copy");area.remove()}catch(error){}
  if(copied)say("Ссылка со стилем скопирована в буфер обмена");
  else if(typeof prompt==="function"){prompt("Скопируйте ссылку со стилем:",link);copied=true}
  else say("Не удалось скопировать ссылку");
  return copied?link:"";
 }catch(error){say("Не удалось создать ссылку со стилем");return ""}
}
function hideRecipeBanner(){$("recipeBanner")?.classList.add("hidden")}
function clearRecipeHash(){try{if(String(location.hash||"").startsWith(RECIPE_HASH_PREFIX))history.replaceState(null,"",location.pathname+location.search)}catch(error){}}
async function checkRecipeFromLocation(){
 try{
  const hash=String(location.hash||"");
  if(!hash.startsWith(RECIPE_HASH_PREFIX)){pendingRecipe=null;hideRecipeBanner();return false}
  const recipe=await decodeRecipeCode(hash.slice(RECIPE_HASH_PREFIX.length));
  if(!recipe){pendingRecipe=null;hideRecipeBanner();return false}
  pendingRecipe=recipe;
  const banner=$("recipeBanner"),text=$("recipeBannerText");
  if(text)text.textContent="В ссылке стиль: "+(recipe.title||"TGRMLither")+". Применить к текущему изображению?";
  if(banner)banner.classList.remove("hidden");
  return true;
 }catch(error){pendingRecipe=null;hideRecipeBanner();return false}
}
function applyPendingRecipe(){
 if(!pendingRecipe){hideRecipeBanner();return false}
 const recipe=pendingRecipe,target=recipe.workspace,previousMode=mode,loaded=cloneSettings(recipe.settings);
 if(target==="shape")loaded.algorithm="shape";else if(target==="script")loaded.algorithm="ascii";else if(["shape","ascii"].includes(loaded.algorithm))loaded.algorithm=cloneSettings(workspaceSettings.editor).algorithm||"bayer4";
 setMode(target);
 s=cloneSettings(loaded);
 if(s.palette==="custom"&&Array.isArray(s.customColors)&&s.customColors.length>=2)pal.custom.c=[...s.customColors];
 const nextWorkspaces={...workspaceSettings,[target]:cloneSettings(s)};
 if(!store("tgrmlithering-workspaces",nextWorkspaces)){setMode(previousMode);say("Не удалось сохранить стиль из ссылки");return false}
 workspaceSettings=nextWorkspaces;
 animationScrubBase=cloneSettings(s);animationScrubPreviewed=false;animationPreviewFrame=null;animationCurrentMs=0;
 sync();initPalettes();renderActivePaletteEditor();sync();render();if(target==="script")updateGlyphPreview();
 animationRefreshTrackOptions();animationRefreshUI();animationScrubBase=cloneSettings(s);
 pendingRecipe=null;hideRecipeBanner();clearRecipeHash();quickStartComplete("style");say("Стиль из ссылки применён");
 return true;
}
function dismissPendingRecipe(){pendingRecipe=null;hideRecipeBanner();clearRecipeHash()}
function initRecipeLink(){
 if($("recipeApply"))$("recipeApply").onclick=applyPendingRecipe;
 if($("recipeDismiss"))$("recipeDismiss").onclick=dismissPendingRecipe;
 window.addEventListener("hashchange",()=>{if(String(location.hash||"").startsWith(RECIPE_HASH_PREFIX))checkRecipeFromLocation();else hideRecipeBanner()});
 checkRecipeFromLocation();
}
function initServiceWorkerUpdates(){
 if(!("serviceWorker"in navigator)||!/^https?:/.test(location.protocol))return;
 let reloadAfterUpdate=false,reloading=false;
 const showUpdate=worker=>{window.__tgrmWaitingWorker=worker;const banner=$("updateBanner");if(banner)banner.classList.remove("hidden")};
 const trackWorker=worker=>{if(!worker)return;const onState=()=>{if(worker.state==="installed"&&navigator.serviceWorker.controller)showUpdate(worker)};worker.addEventListener("statechange",onState);onState()};
 $("updateReload").onclick=()=>{const waiting=window.__tgrmWaitingWorker;if(waiting){reloadAfterUpdate=true;try{waiting.postMessage({type:"SKIP_WAITING"})}catch(error){location.reload()}}else location.reload()};
 navigator.serviceWorker.addEventListener("controllerchange",()=>{if(reloadAfterUpdate&&!reloading){reloading=true;location.reload()}});
 navigator.serviceWorker.register("./sw.js").then(registration=>{
  if(registration.waiting)showUpdate(registration.waiting);
  if(registration.installing)trackWorker(registration.installing);
  registration.addEventListener("updatefound",()=>trackWorker(registration.installing));
  document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&navigator.onLine)registration.update().catch(()=>{})});
 }).catch(()=>{});
}
function init(){initProcessingWorker();bindUserBackupControls();bindCanvasRecovery();window.__tgrmlitherWaitForPreview=waitForProcessingPreview;window.__tgrmlitherWorkerStatus=()=>({available:!!processingWorker,failed:processingWorkerFailed,threshold:WORKER_PIXEL_THRESHOLD,timeoutMs:workerRequestTimeoutMs});
 if(["localhost","127.0.0.1","::1"].includes(location.hostname)){
  window.__tgrmlitherSetWorkerTimeoutForTests=ms=>{
   const value=Number(ms);
   if(!Number.isFinite(value))return false;
   workerRequestTimeoutMs=clamp(Math.round(value),100,180000);
   return true;
  };
  window.__tgrmlitherSetCanvasRecoveryTimeoutForTests=ms=>{const value=Number(ms);if(!Number.isFinite(value))return false;canvasRecoveryTimeoutMs=clamp(Math.round(value),100,30000);return true};
  window.__tgrmlitherCanvasStatus=()=>({recovering:canvasRecoveryActive,timeoutMs:canvasRecoveryTimeoutMs,outputId:out?.id,outputConnected:!!out?.isConnected});
  window.__tgrmlitherResourceStatus=resourceStatus;
  window.__tgrmStorageStatus=()=>tgrmStorageSnapshot();
  window.__tgrmTourStatus=tourStatus;
  window.__tgrmLivePerf=()=>({fps:livePerfFps,level:liveQualityLevel,label:$("livePerf")?.textContent||""});
  window.__tgrmLiveAdaptiveStepForTests=(fps,level)=>liveAdaptiveLevel(Number(fps),Number(level));
  window.__tgrmLiveAdaptiveCycleForTests=(fps,level)=>{
   liveQualityLevel=clamp(Math.round(Number(level)||0),0,LIVE_QUALITY_LEVELS.length-1);
   const now=performance.now(),step=Math.max(40,1000/Math.max(1,Number(fps)||1));
   livePerfSamples=[];for(let index=7;index>=0;index--)livePerfSamples.push(now-index*step);
   liveLastAdapt=now-3000;livePerfFps=0;liveRecordPerf(now);
   return {level:liveQualityLevel,fps:livePerfFps,label:$("livePerf")?.textContent||""};
  };
  window.__tgrmLiveSetQualityForTests=level=>{liveQualityLevel=clamp(Math.round(Number(level)||0),0,LIVE_QUALITY_LEVELS.length-1);livePerfSamples=[];livePerfFps=0;liveLastAdapt=performance.now();updateLiveUI();return liveQualityLevel};
  window.__tgrmLiveStatus=()=>({active:!!liveStream,starting:liveStarting,ready:liveFrameReady,mirror:liveMirror,facing:liveFacing,sourceWidth:liveVideo?.videoWidth||0,sourceHeight:liveVideo?.videoHeight||0,frameWidth:liveFrameCanvas?.width||0,frameHeight:liveFrameCanvas?.height||0,outputWidth:$("liveOutput")?.width||0,outputHeight:$("liveOutput")?.height||0,engine:document.body.dataset.liveProcessingEngine||"",recording:!!(liveRecorder&&liveRecorder.state!=="inactive"),gifRecording:!!liveGif,gifFrames:liveGif?.frames||0});
  window.__tgrmlitherSetImageDecodeTimeoutForTests=ms=>{
   const value=Number(ms);
   if(!Number.isFinite(value))return false;
   imageDecodeTimeoutMs=clamp(Math.round(value),100,180000);
   return true;
  };
 }buildWorkflowEffectsPanels();initInspectorSections();renumberInspectorSections();initPalettes();initAlgorithmStack();renderPaletteLibrary();controls();bindPaletteEditorControls();bindShapePresetControls();bindThemeControls();bindShellControls();bindInspectorLevel();initAlgorithmSearch();sync();updateGlyphPreview();$("temporalStop").disabled=true;initQuickStart();initRecipeLink();loadImage(drawDemo(),"demo-image",true);recordHistorySnapshot();initAnimationStudio();presets.forEach(p=>{});renderPresets();renderBatch();
$("openImage").onclick=$("emptyOpen").onclick=openImage;$("paletteExtractCount").onchange=()=>{const value=clamp(Number($("paletteExtractCount").value)||6,2,16);s.levels=value;if($("levels"))$("levels").value=String(value);if($("levelsV"))$("levelsV").textContent=String(value);if(WORKSPACE_NAMES.includes(mode))saveWorkspaceSettings(mode);queueRender()};$("commandBtn").onclick=toggleCommandPalette;$("commandModal").onclick=e=>{if(e.target===$("commandModal"))closeCommandPalette()};$("commandInput").addEventListener("input",()=>{commandActive=0;renderCommandPalette()});$("commandInput").addEventListener("keydown",e=>{if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();if(!commandFiltered.length)return;commandActive=(commandActive+(e.key==="ArrowDown"?1:-1)+commandFiltered.length)%commandFiltered.length;updateCommandActive();return}if(e.key==="Enter"){e.preventDefault();if(commandFiltered.length)runCommandItem(commandFiltered[commandActive])}});$("shareRecipe").onclick=shareRecipeLink;$("helpBtn").onclick=toggleHelpModal;$("helpClose").onclick=closeHelpModal;$("helpDone").onclick=closeHelpModal;$("helpModal").onclick=e=>{if(e.target===$("helpModal"))closeHelpModal()};$("shapeSvgImportBtn").onclick=()=>$("shapeSvgInput").click();$("shapeSvgInput").onchange=async e=>{const file=e.target.files[0];if(file)try{const text=await readLimitedText(file,MAX_SHAPE_SVG_BYTES,"SVG слишком большой");const doc=new DOMParser().parseFromString(text,"image/svg+xml"),root=doc.documentElement,path=doc.querySelector("path[d]");if(doc.querySelector("parsererror")||!path)throw Error("В SVG должен быть элемент path с атрибутом d");const raw=(root.getAttribute("viewBox")||"0 0 100 100").trim().split(/[\s,]+/).map(Number);if(raw.length!==4||raw.some(v=>!Number.isFinite(v))||raw[2]<=0||raw[3]<=0)throw Error("Некорректный viewBox");const index=clamp(Number($("shapeImportBand").value)||0,0,3),customPath=boundedShapePath(path.getAttribute("d"));if(!customPath)throw Error("Контур SVG слишком сложный или пустой");s.shapeBands=(s.shapeBands||def.shapeBands).map((b,i)=>i===index?({...b,shape:"custom",customPath,customViewBox:raw}):({...b}));s.customShapePath=customPath;s.customShapeViewBox=raw;const saved=WORKSPACE_NAMES.includes(mode)&&saveWorkspaceSettings(mode);$("shapeSvgStatus").textContent=file.name+" · SVG → диапазон "+(index+1);sync();render();say(saved?"SVG назначен диапазону "+(index+1):"SVG назначен, но не удалось сохранить профиль. Проверьте свободное место в хранилище.")}catch(err){$("shapeSvgStatus").textContent=err.message||"SVG не распознан";say("Не удалось импортировать SVG-форму")}e.target.value=""};$("videoOpen").onclick=$("videoEmptyOpen").onclick=()=>$("videoInput").click();$("videoInput").onchange=e=>{const file=e.target.files[0];if(file)loadVideo(file);e.target.value=""};$("videoSource").addEventListener("loadeddata",renderVideoFrame);$("videoSource").addEventListener("seeked",renderVideoFrame);$("videoSource").addEventListener("timeupdate",()=>{if(mode==="video"&&$("videoSource").paused)renderVideoFrame()});$("videoSource").addEventListener("ended",()=>{if(mode!=="video")return;animationPlaying=false;const play=$("animationPlay"),stop=$("animationStop");if(play)play.disabled=false;if(stop)stop.disabled=true;animationCurrentMs=videoAnimationTimeMs($("videoSource"));if($("animationScrub"))$("animationScrub").value=String(animationCurrentMs);if($("animationTimeLabel"))$("animationTimeLabel").textContent=animationFormatTime(animationCurrentMs)});$("videoTimeline").oninput=e=>{const v=$("videoSource");if(v.duration){v.currentTime=Number(e.target.value);renderVideoFrame()}};$("videoPlay").onclick=()=>{const v=$("videoSource");if(videoExportStarting){v.pause();stopVideoExport(true);return}if(!v.src){$("videoInput").click();return}if(videoRecorder&&videoRecorder.state!=="inactive"){v.pause();stopVideoExport(true);$("videoPlay").textContent="▶ Воспроизвести";return}if(v.paused){if(v.ended)v.currentTime=0;v.play().then(()=>{if(!videoRaf)videoRaf=requestAnimationFrame(videoLoop);$("videoPlay").textContent="Ⅱ Пауза";if(mode==="video"&&animationHasContent()){animationPlaying=true;if($("animationPlay"))$("animationPlay").disabled=true;if($("animationStop"))$("animationStop").disabled=false}}).catch(()=>say("Не удалось запустить видео"))}else{v.pause();if(mode==="video"){animationPlaying=false;if($("animationPlay"))$("animationPlay").disabled=false;if($("animationStop"))$("animationStop").disabled=true}$("videoPlay").textContent="▶ Воспроизвести";renderVideoFrame()}};$("videoExport").onclick=exportProcessedVideo;$("videoExportOffline").onclick=exportProcessedVideoOffline;$("videoGif").onclick=exportProcessedVideoGif;$("videoPlay").disabled=true;$("videoExport").disabled=true;$("videoExportOffline").disabled=true;$("videoGif").disabled=true;$("liveStart").onclick=toggleLiveCamera;$("liveEmptyStart").onclick=toggleLiveCamera;$("liveSwitch").onclick=switchLiveCamera;$("liveSnapshot").onclick=liveSnapshotToEditor;$("liveRecord").onclick=toggleLiveRecording;$("liveGif").onclick=toggleLiveGif;$("liveMirror").onclick=()=>{if(!liveStream)return;liveMirror=!liveMirror;updateLiveUI();renderLiveFrame()};updateLiveUI();$("imageInput").onchange=async e=>{const f=e.target.files?.[0];if(f)await loadImageFile(f);e.target.value=""};
window.addEventListener("paste",async e=>{
 const items=Array.from(e.clipboardData?.items||[]),item=items.find(entry=>String(entry.type||"").startsWith("image/"));
 if(!item)return;const file=item.getAsFile?.();if(!file)return;e.preventDefault();
 const type=file.type||"image/png",extension=type==="image/jpeg"?"jpg":type==="image/webp"?"webp":type==="image/gif"?"gif":"png";
 const named=new File([file],"clipboard-image."+extension,{type});
 await loadImageFile(named,"Изображение вставлено из буфера обмена");
});
function updateFullscreenButton(){
 const active=!!document.fullscreenElement,button=$("fullscreenBtn");
 button.textContent=active?"⛶ Выход":"⛶";button.title=active?"Выйти из полного экрана":"Редактор на весь экран";button.setAttribute("aria-label",button.title);
}
$("fullscreenBtn").onclick=async()=>{
 try{if(document.fullscreenElement)await document.exitFullscreen();else if(document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen();else throw Error("fullscreen unavailable");updateFullscreenButton()}
 catch(err){say("Полный экран недоступен в этом браузере")}
};
document.addEventListener("fullscreenchange",updateFullscreenButton);
updateFullscreenButton();
renumberInspectorSections();
$("reset").onclick=()=>{if(!WORKSPACE_NAMES.includes(mode))return;if(!confirm("Сбросить настройки только текущего пространства? Остальные пространства и пресеты не изменятся."))return;const previous=cloneSettings(s),algo=mode==="shape"?"shape":mode==="script"?"ascii":"bayer4";s=cloneSettings({...def,algorithm:algo,effects:[]});if(!saveWorkspaceSettings(mode)){s=previous;sync();render();return}sync();render();say("Настройки текущего пространства сброшены")};
$("randomize").onclick=()=>{if(!WORKSPACE_NAMES.includes(mode))return;const previous=cloneSettings(s),a=Object.keys(labels).filter(k=>k!=="ascii"&&k!=="shape"),p=Object.keys(pal);s.algorithm=a[Math.floor(Math.random()*a.length)];s.palette=p[Math.floor(Math.random()*p.length)];s.scale=2+Math.floor(Math.random()*15);s.levels=2+Math.floor(Math.random()*15);s.contrast=80+Math.floor(Math.random()*70);s.threshold=-25+Math.floor(Math.random()*51);s.effects=randomEffectSelection(.68);if(!saveWorkspaceSettings(mode)){s=previous;sync();render();return}sync();render();say("Случайный стиль: "+(labels[s.algorithm]||s.algorithm)+" · "+((pal[s.palette]||{}).name||s.palette))};$("shuffle").onclick=()=>{if(!WORKSPACE_NAMES.includes(mode))return;const previous=cloneSettings(s),rnd=(a,b)=>Math.round(a+Math.random()*(b-a));s.scale=rnd(2,16);s.levels=rnd(2,16);s.threshold=rnd(-50,50);s.contrast=rnd(70,160);s.brightness=rnd(-35,35);s.midtones=rnd(20,80);s.highlights=rnd(20,80);s.blur=rnd(0,3);s.depth=rnd(25,100);s.patternAngle=rnd(0,180);s.jitter=rnd(0,70);s.effectStrength=Object.fromEntries(EFFECT_KEYS.map(k=>[k,rnd(10,100)]));if(!s.effects?.length)s.effects=randomEffectSelection(.78);if(!saveWorkspaceSettings(mode)){s=previous;sync();render();return}sync();render();say("Параметры перемешаны")};
$("toggleOriginal").onclick=()=>{original=!original;$("toggleOriginal").textContent=original?"◉ Показать результат":"◉ Показать оригинал";updateCompareUI();render()};$("compareToggle").onclick=()=>{const wasOriginal=original;compareEnabled=!compareEnabled;if(compareEnabled)original=false;$("toggleOriginal").textContent=original?"◉ Показать результат":"◉ Показать оригинал";if(wasOriginal)render();else updateCompareUI()};$("compareRange").oninput=e=>{comparePosition=clamp(Number(e.target.value)||0,0,100);updateCompareUI()};window.addEventListener("resize",()=>requestAnimationFrame(updateCompareUI));$("zoom").onchange=zoom;$("undo").onclick=undoAction;$("redo").onclick=redoAction;
$("png").onclick=()=>exportImage("png");$("topExport").onclick=openExportModal;$("exportCancel").onclick=closeExportModal;$("exportConfirm").onclick=confirmExport;$("exportFormat").onchange=updateExportFormatUI;$("exportScale").onchange=updateExportFormatUI;document.querySelectorAll("#exportQuickFormats [data-export-format]").forEach(button=>button.onclick=()=>{$("exportFormat").value=button.dataset.exportFormat;updateExportFormatUI()});$("exportJpegQuality").oninput=e=>{$("exportJpegQualityValue").textContent=e.target.value+"%";$("jpegQuality").value=e.target.value;$("jpegQuality").dispatchEvent(new Event("input",{bubbles:true}))};$("exportJpegQuality").onchange=()=>$("jpegQuality").dispatchEvent(new Event("change",{bubbles:true}));$("exportModal").onclick=e=>{if(e.target===$("exportModal"))closeExportModal()};$("jpg").onclick=()=>exportImage("jpeg");$("copy").onclick=copyResult;const prepareVectorExport=async()=>{if(original){original=false;$("toggleOriginal").textContent="◉ Показать оригинал";renderImmediate()}await waitForProcessingPreview()};$("svgColor").onclick=async()=>{await prepareVectorExport();if(exportSvg(false))markResultExported()};$("svgBlack").onclick=async()=>{await prepareVectorExport();if(exportSvg(true))markResultExported()};$("svgCmyk").onclick=async()=>{await prepareVectorExport();if(exportCmykSvg())markResultExported()};
$("exportPrintPdf").onclick=async()=>{await preparePrintRaster();await exportPrintPdf()};
$("exportSvgMm").onclick=async()=>{await preparePrintRaster();exportSvgMm()};
$("embroideryAnalyze").onclick=async()=>{await preparePrintRaster();const analysis=embroideryAnalyze();embroideryUpdateReport(analysis);if(analysis&&analysis.stitches)say("Вышивка: "+analysis.colors.length+" ниток · "+analysis.stitches+" стежков · "+embroideryMm(analysis.widthMm)+" × "+embroideryMm(analysis.heightMm)+" мм")};
$("exportEmbroiderySvg").onclick=exportEmbroiderySvg;$("exportEmbroideryPdf").onclick=exportEmbroideryPdf;
$("stitchSize").onchange=()=>{const value=clamp(Number($("stitchSize").value)||2.5,1,10);$("stitchSize").value=String(value);scheduleEmbroideryReport()};
$("embroideryClean").onchange=scheduleEmbroideryReport;
$("vectorDetail").onchange=()=>say("Детализация SVG: "+$("vectorDetail").selectedOptions[0].textContent);
$("vectorThreshold").oninput=()=>{$("vectorThresholdV").textContent=$("vectorThreshold").value};
$("printDpi").onchange=()=>{$("printDpi").value=String(clamp(Math.round(Number($("printDpi").value)||300),72,1200));scheduleEmbroideryReport()};
$("cmykCell").oninput=()=>{$("cmykCellV").textContent=$("cmykCell").value+" px"};$("temporalPlay").onclick=()=>startTemporal(false);$("temporalStop").onclick=stopTemporal;$("temporalRecord").onclick=()=>startTemporal(true);$("saveProject").onclick=$("saveProjectMenu").onclick=project;$("openProjectMenu").onclick=()=>$("projectInput").click();$("projectInput").onchange=e=>{if(e.target.files[0])loadProject(e.target.files[0]);e.target.value=""};
$("offlineBtn").onclick=saveStandalone;$("savePresetMenu").onclick=$("savePresetLibrary").onclick=savePreset;$("exportPresets").onclick=()=>download(new Blob([JSON.stringify({format:"tgrmlithering-presets",version:1,presets:loadStore("ditherlab-presets",[])},null,2)],{type:"application/json"}),"TGRMLither-presets.json");$("importPresets").onclick=()=>$("presetInput").click();$("presetInput").onchange=async e=>{const f=e.target.files[0];if(f)try{const j=JSON.parse(await readLimitedText(f,MAX_IMPORT_JSON_BYTES,"Файл пресетов слишком большой")),items=Array.isArray(j)?j:(j.presets||[]);if(!items.length)throw Error("presets");const valid=items.slice(0,500).filter(p=>p&&typeof p.name==="string"&&p.c&&typeof p.c==="object").slice(0,100);if(!valid.length)throw Error("presets");const saved=loadStore("ditherlab-presets",[]),existing=Array.isArray(saved)?saved.filter(p=>p&&typeof p.name==="string"&&p.c&&typeof p.c==="object"):[];const next=[...valid,...existing].slice(0,100);if(!store("ditherlab-presets",next))return;custom=next;renderPresets();say("Пресеты импортированы")}catch(err){say("Файл пресетов слишком большой или не распознан")}e.target.value=""};$("downloadTxt").onclick=async()=>{if(!src)return;await waitForProcessingPreview();if(!ascii){const canvas=renderProcessingCanvas(src,s,"script");releaseCanvasBuffer(canvas)}download(new Blob([ascii],{type:"text/plain;charset=utf-8"}),slug(srcName)+"-script-slayer.txt")};
$("asciiPlay").onclick=()=>startAsciiAnimation(false);$("asciiStop").onclick=stopAsciiAnimation;$("asciiExportWebm").onclick=()=>startAsciiAnimation(true);
document.querySelectorAll(".navbtn[data-mode]").forEach(b=>b.onclick=()=>setMode(b.dataset.mode));$("homeLogo").onclick=e=>{e.preventDefault();setMode("editor")};$("randomize").classList.toggle("hidden",mode!=="editor");$("shuffle").classList.toggle("hidden",mode!=="editor");
$("batchBrowse").onclick=()=>$("batchInput").click();$("batchInput").onchange=e=>{addBatch(e.target.files);e.target.value=""};for(const id of ["batchFormat","batchScale","batchConcurrency","batchPrefix","batchSuffix"]){const el=$(id);if(el){el.onchange=updateBatchOutputUI;el.oninput=updateBatchOutputUI}}if($("batchQuality"))$("batchQuality").oninput=updateBatchOutputUI;$("batchReport").onclick=downloadBatchReport;updateBatchOutputUI();$("batchDrop").ondragover=e=>{e.preventDefault();$("batchDrop").style.borderColor="var(--acid)"};$("batchDrop").ondragleave=()=>$("batchDrop").style.borderColor="";$("batchDrop").ondrop=e=>{e.preventDefault();$("batchDrop").style.borderColor="";addBatch(e.dataTransfer.files)};$("runBatch").onclick=runBatch;$("downloadBatchZip").onclick=downloadBatchArchive;$("clearBatch").onclick=()=>{if(batchRunning)return;batch=[];batchResultsData=[];batchLastSlots=[];batchResultsBytes=0;resourceMetrics.batchResultBytes=0;revokeBatchDownloadUrls();renderBatch();$("batchResults").innerHTML="";$("batchProgress").style.width="0%";$("batchProgressTrack").setAttribute("aria-valuenow","0");$("batchProgressCount").textContent="0 / 0";$("batchProgressLabel").textContent="Ожидает файлов";$("downloadBatchZip").disabled=true;$("batchReport").disabled=true};$("cancelBatch").onclick=()=>{if(!batchRunning)return;batchCancelRequested=true;$("cancelBatch").disabled=true;$("batchProgressLabel").textContent="Остановка после текущего файла…";say("Остановка после текущего файла…")};
let stage=$("stage");
 stage.addEventListener("dragenter",e=>{if(!Array.from(e.dataTransfer?.types||[]).includes("Files"))return;e.preventDefault();if(!stage.contains(e.relatedTarget))stage.classList.add("drag")});
 stage.addEventListener("dragover",e=>{if(Array.from(e.dataTransfer?.types||[]).includes("Files"))e.preventDefault()});
 stage.addEventListener("dragleave",e=>{if(Array.from(e.dataTransfer?.types||[]).includes("Files")&&!stage.contains(e.relatedTarget))stage.classList.remove("drag")});
 stage.addEventListener("drop",async e=>{
  if(!Array.from(e.dataTransfer?.types||[]).includes("Files"))return;
  e.preventDefault();stage.classList.remove("drag");
  const dropped=Array.from(e.dataTransfer?.files||[]);
  const image=dropped.find(item=>String(item.type||"").startsWith("image/"));
  if(image)await loadImageFile(image);
  else if(dropped.length)say("Перетащите файл изображения (PNG, JPEG, WebP, GIF или BMP)");
 });
 document.addEventListener("dragover",e=>{if(Array.from(e.dataTransfer?.types||[]).includes("Files"))e.preventDefault()});
 document.addEventListener("drop",e=>{if(Array.from(e.dataTransfer?.types||[]).includes("Files"))e.preventDefault()});
$("modalCancel").onclick=()=>$("modal").classList.add("hidden");$("modal").onclick=e=>{if(e.target===$("modal"))$("modal").classList.add("hidden")};document.addEventListener("keydown",e=>{
 if(hotkeyCaptureId){handleHotkeyCaptureKey(e);return}
 if(tourState){
  if(e.key==="Escape"){e.preventDefault();tourClose();return}
  if(e.key==="ArrowRight"){e.preventDefault();if(tourState.index>=tourSteps.length-1)tourClose();else tourSetStep(tourState.index+1);return}
  if(e.key==="ArrowLeft"){e.preventDefault();if(tourState.index>0)tourSetStep(tourState.index-1);return}
  if(e.key==="Tab"){
   const focusables=[...$("tourOverlay").querySelectorAll("button:not([disabled])")];
   if(focusables.length){e.preventDefault();const at=focusables.indexOf(document.activeElement),next=at<0?0:(at+(e.shiftKey?-1:1)+focusables.length)%focusables.length;focusables[next].focus()}
   return;
  }
  return;
 }
 if(e.key==="Escape"){
  $("modal").classList.add("hidden");closeExportModal();closeHelpModal();closeHotkeysModal();closeCommandPalette();closeWhatsNew();
  const activeMenu=document.querySelector("#themeMenu[open]");if(activeMenu)activeMenu.open=false;
  return;
 }
 const target=e.target,textEditing=target?.isContentEditable||(target?.matches?.("input,textarea")&&["text","search","url","email","password","number"].includes(String(target.type||"").toLowerCase())),interactive=!!target?.closest?.("input,select,textarea,button,summary,a,[contenteditable='true'],[role='button']");
 const modalOpen=!$("helpModal").classList.contains("hidden")||!$("exportModal").classList.contains("hidden")||!$("modal").classList.contains("hidden")||!$("commandModal").classList.contains("hidden")||!$("whatsNewModal").classList.contains("hidden")||!$("hotkeysModal").classList.contains("hidden")||!!$("themeMenu").open;
 const combo=comboFromKeyboardEvent(e),hotkeyId=combo?hotkeyActionForCombo(combo):"";
 if(hotkeyId==="openImage"){e.preventDefault();openImage();return}
 if(hotkeyId==="commandPalette"){if(!$("hotkeysModal")?.classList.contains("hidden"))return;e.preventDefault();toggleCommandPalette();return}
 if(hotkeyId==="saveProject"&&!textEditing){e.preventDefault();project();return}
 if(hotkeyId==="exportDialog"&&!textEditing){e.preventDefault();openExportModal();return}
 if(hotkeyId==="undo"&&!textEditing){e.preventDefault();undoAction();return}
 if(hotkeyId==="redo"&&!textEditing){e.preventDefault();redoAction();return}
 const animationFocus=!!target?.closest?.("#animationDock");
 const shiftLetter=name=>e.code==="Key"+name||(!e.code&&String(e.key||"").toLowerCase()===name.toLowerCase());
 if(animationFocus&&(e.ctrlKey||e.metaKey)&&!e.altKey&&!textEditing&&!$("animationDock").classList.contains("hidden")){
  if(shiftLetter("C")&&animationSelectedKeys.length){e.preventDefault();animationCopySelectedKeys();return}
  if(shiftLetter("V")&&animationKeyClipboard&&animationKeyClipboard.length){e.preventDefault();animationPasteKeys();return}
  if(shiftLetter("D")&&animationSelectedKeys.length){e.preventDefault();animationDuplicateSelectedKeys();return}
 }
 if(hotkeyId==="openHelp"&&!textEditing&&!interactive){e.preventDefault();toggleHelpModal();return}
 const plainAllowed=!textEditing&&!interactive&&!modalOpen;
 if(!plainAllowed)return;
 if(hotkeyId==="toggleOriginal"&&mode==="editor"){e.preventDefault();$("toggleOriginal").click();return}
 if(hotkeyId==="compareToggle"&&mode==="editor"){e.preventDefault();$("compareToggle").click();return}
 if(hotkeyId==="prevAlgorithm"&&["editor","batch","video"].includes(mode)){e.preventDefault();stepAlgorithm(-1);return}
 if(hotkeyId==="nextAlgorithm"&&["editor","batch","video"].includes(mode)){e.preventDefault();stepAlgorithm(1);return}
 if(hotkeyId==="playAnimation"&&ANIMATION_MODES.includes(mode)&&!$("animationDock").classList.contains("hidden")){e.preventDefault();if(animationPlaying)animationStopPlayback(true);else animationPlay();return}
 if(hotkeyId==="exportGif"&&["editor","shape","script"].includes(mode)&&!$("animationDock").classList.contains("hidden")){e.preventDefault();animationExportGif();return}
});
initHotkeys();
initWhatsNewAndTour();
bindStorageControls();
tgrmSeedIndexedDBFromLocalStorage([...USER_DATA_STORAGE_KEYS,QUICK_START_STORAGE_KEY]);
initServiceWorkerUpdates();
}
standaloneHtmlTemplate="<!doctype html>\n"+document.documentElement.outerHTML;
init();
})().catch(error=>{try{console.error("TGRMLither startup failed",error)}catch(ignored){}});
