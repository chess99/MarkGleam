import { check } from './model.ts'

const invalid='Invalid or unsupported still image'
function dimensions(w:number,h:number) {
  check(w>0 && h>0 && w<=4096 && h<=4096 && w*h<=2_000_000,invalid,415)
}
function webpSize(b:Uint8Array<ArrayBuffer>){
  const d=new DataView(b.buffer,b.byteOffset,b.byteLength)
  const tag=(i:number)=>String.fromCharCode(...b.subarray(i,i+4))
  check(b.length>=20 && tag(0)==='RIFF' && tag(8)==='WEBP' && d.getUint32(4,true)===b.length-8,invalid,415)
  let width=0,height=0,xw=0,xh=0,count=0
  for(let at=12;at<b.length;){
    check(++count<=32 && at+8<=b.length,invalid,415)
    const type=tag(at),n=d.getUint32(at+4,true),p=at+8,end=p+n+(n%2)
    check(end<=b.length && (!(n%2)||b[end-1]===0),invalid,415)
    if(type==='VP8X'){
      check(at===12 && n===10 && !(b[p]&0xc3),invalid,415)
      xw=1+(d.getUint32(p+4,true)&0xffffff);xh=1+(b[p+7]|b[p+8]<<8|b[p+9]<<16);dimensions(xw,xh)
    }else if(type==='VP8L'){
      check(!width && n>=5 && b[p]===0x2f && !(b[p+4]&0xe0),invalid,415)
      const size=d.getUint32(p+1,true);width=1+(size&16383);height=1+((size>>>14)&16383)
    }else if(type==='VP8 '){
      check(!width && n>=10 && !(b[p]&1) && b[p+3]===157 && b[p+4]===1 && b[p+5]===42,invalid,415)
      width=d.getUint16(p+6,true)&16383;height=d.getUint16(p+8,true)&16383
    }else check(['ICCP','EXIF','XMP ','ALPH'].includes(type) && xw,invalid,415)
    at=end
  }
  dimensions(width,height);check(!xw||(xw===width&&xh===height),invalid,415)
  return {width,height}
}
const crcTable=Array.from({length:256},(_,v)=>{for(let i=0;i<8;i++)v=(v&1?0xedb88320:0)^(v>>>1);return v>>>0})
function chunk(name:string,data:Uint8Array){
  const b=new Uint8Array(12+data.length),d=new DataView(b.buffer)
  d.setUint32(0,data.length);b.set(new TextEncoder().encode(name),4);b.set(data,8)
  let crc=0xffffffff;for(let i=4;i<b.length-4;i++)crc=crcTable[(crc^b[i])&255]^(crc>>>8)
  d.setUint32(b.length-4,(crc^0xffffffff)>>>0);return b
}
// Normalize foreign containers to one non-animated, metadata-free raster format.
export async function normalizeImage(type:string,b:Uint8Array<ArrayBuffer>,max:number){
  let pixels:{width:number;height:number;data:Uint8Array}
  try{
    if(type==='image/jpeg'){
      check(b[0]===255&&b[1]===216&&b[b.length-2]===255&&b[b.length-1]===217,invalid,415)
      const jpeg=await import('jpeg-js')
      pixels=jpeg.decode(b,{useTArray:true,tolerantDecoding:false,maxResolutionInMP:2,maxMemoryUsageInMB:48})
    }else{
      const size=webpSize(b),webp=await import('@stacksjs/ts-webp')
      pixels=webp.decode(b)
      check(pixels.width===size.width && pixels.height===size.height,invalid,415)
    }
    dimensions(pixels.width,pixels.height)
    check(pixels.data.length===pixels.width*pixels.height*4,invalid,415)
  }catch{check(false,invalid,415)}
  const {width,height,data}=pixels, stride=width*4,raw=new Uint8Array((1+stride)*height)
  for(let y=0;y<height;y++)raw.set(data.subarray(y*stride,(y+1)*stride),y*(1+stride)+1)
  const zipped=new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer())
  check(zipped.length+57<=max,'Image exceeds the normalized size limit',413)
  const head=new Uint8Array(13),view=new DataView(head.buffer)
  view.setUint32(0,width);view.setUint32(4,height);head[8]=8;head[9]=6
  return new Uint8Array(await new Blob([new Uint8Array([137,80,78,71,13,10,26,10]),chunk('IHDR',head),chunk('IDAT',zipped),chunk('IEND',new Uint8Array())]).arrayBuffer())
}
