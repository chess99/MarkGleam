import { sql } from 'drizzle-orm'
import { sessionDigest, sessionUser } from './auth.ts'
import { Selection } from './db/select.ts'
import { BatchConflict } from './db/runtime.ts'
import { access, readOnly, type Repo, type Scope } from './db/repo.ts'
import { check, hex, object, throttle } from './model.ts'
import { permissions } from './roles.ts'
import type { RelationalDb } from './storage.ts'

export type Bytes = Uint8Array<ArrayBuffer>
export interface ObjectStore {
  put(id: string, bytes: Bytes): Promise<void>
  get(id: string): Promise<ArrayBuffer | null>
  delete(id: string): Promise<void>
}
export type FileStores = { blog?: ObjectStore; tickets?: ObjectStore; avatars?: ObjectStore; presets?: ObjectStore }
export const uid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
export const imageLimit = 8 * 1024 * 1024
export const digest = async (bytes: Bytes) => hex(await crypto.subtle.digest('SHA-256', bytes))
// Better Auth may read its own store while resolving a browser request. Resolve it outside
// the application transaction; then recheck the same session and permissions inside each write.
export async function fileSession(req:Request) {
  check(!req.headers.has('authorization'), '请使用浏览器登录', 403)
  return sessionDigest(req)
}
export async function actor(repo:Repo, db:RelationalDb, session:string) {
  const q = new Selection(repo,db)
  await q.identity({ session })
  const user = sessionUser(q.s, session)
  check(user, '请先登录',401)
  const scopes = permissions(q.s,user)
  return { user, selection:q, may:(name:string) => user.role==='admin' || scopes.includes(name) }
}
export function audit(repo:Repo, user:string, event:string, target:string) {
  repo.writes.push({query:sql`INSERT INTO audit_logs (id,user_id,operation,role_change_json,created_at)
    VALUES (${crypto.randomUUID()},${user},${event},${JSON.stringify({id:target})},${Date.now()})`, expected:1})
}
export async function bounded(req:Request, max:number) {
  check(Number(req.headers.get('content-length')) <= max,'文件过大',413)
  const reader = req.body?.getReader()
  check(reader,'需要请求内容')
  const declared = Number(req.headers.get('content-length'))
  let output = new Uint8Array(Number.isSafeInteger(declared) && declared > 0 ? declared : Math.min(64 * 1024, max))
  let length = 0
  try {
    for (;;) {
      const {done,value} = await reader.read(); if(done) break
      const next = length + value.byteLength
      if (next > max) { await reader.cancel(); check(false,'文件过大',413) }
      if (next > output.length) {
        const expanded = new Uint8Array(Math.min(max, Math.max(next, output.length * 2)))
        expanded.set(output)
        output = expanded
      }
      output.set(value, length)
      length = next
    }
  } finally {reader.releaseLock()}
  return output.subarray(0, length)
}
export async function jsonInput(req:Request) {
  check(req.headers.get('content-type')?.split(';')[0]==='application/json','请提交 JSON',415)
  const bytes=await bounded(req,220000)
  let value:unknown
  try {value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))} catch {check(false,'JSON 无效')}
  check(object(value),'JSON 无效');return value
}

const crcTable=Array.from({length:256},(_,v)=>{for(let i=0;i<8;i++)v=(v&1?0xedb88320:0)^(v>>>1);return v>>>0})
// Decode bounded scanlines, reject malformed chunks/animation, and discard ancillary metadata.
// Only 8-bit, noninterlaced grayscale/RGB/GA/RGBA PNGs; never store the original byte stream.
export async function readImage(req:Request):Promise<Bytes> {
  const type=req.headers.get('content-type')?.split(';')[0]??''
  check(['image/png','image/jpeg','image/webp'].includes(type),'Unsupported image format',415)
  const bytes=await bounded(req,imageLimit)
  if(type!=='image/png')return (await import('./image-normalize.ts')).normalizeImage(type,bytes)
  const bad='PNG 格式无效，需使用 8 位、非交错的灰度或 RGB 图片'
  const sig=[137,80,78,71,13,10,26,10]
  check(sig.every((v,i)=>bytes[i]===v),bad,415)
  const view=new DataView(bytes.buffer), clean=[bytes.subarray(0,8)], data:Bytes[]=[]
  let at=8, stride=0, height=0, ended=false, closed=false, chunks=0
  while(at+12<=bytes.length){
    check(++chunks<=4096,bad,415)
    const n=view.getUint32(at), end=at+12+n; check(end<=bytes.length,bad,415)
    const t=String.fromCharCode(...bytes.subarray(at+4,at+8))
    let crc=0xffffffff; for(let i=at+4;i<end-4;i++)crc=crcTable[(crc^bytes[i])&255]^(crc>>>8)
    check(((crc^0xffffffff)>>>0)===view.getUint32(end-4),bad,415)
    if(!stride){
      check(t==='IHDR' && n===13,bad,415)
      const w=view.getUint32(at+8); height=view.getUint32(at+12)
      const channels:Record<number,number>={0:1,2:3,4:2,6:4}
      const c=channels[bytes[at+17]]
      check(w && height && w<=4096 && height<=4096 && w*height<=4_000_000 && c && bytes[at+16]===8
        && !bytes[at+18] && !bytes[at+19] && !bytes[at+20],bad,415)
      stride=1+w*c
    } else if(t==='IDAT'){
      check(!closed,bad,415);data.push(bytes.subarray(at+8,end-4))
    } else if(t==='IEND'){
      check(!n && data.length && end===bytes.length,bad,415);ended=true
    } else {
      check(/^[a-z][A-Za-z][A-Z][A-Za-z]$/.test(t) && !['acTL','fcTL','fdAT','tRNS'].includes(t),bad,415)
      if(data.length)closed=true
      at=end;continue
    }
    clean.push(bytes.subarray(at,end));at=end
  }
  check(ended,bad,415)
  const reader=new Blob(data).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
  let length=0
  try {for(;;){const {done,value}=await reader.read();if(done)break
    if(length+value.length>stride*height){await reader.cancel();throw Error()}
    for(let i=(stride-length%stride)%stride;i<value.length;i+=stride)if(value[i]>4){await reader.cancel();throw Error()}
    length+=value.length
  }} catch {check(false,bad,415)} finally {reader.releaseLock()}
  check(length===stride*height,bad,415)
  let kept = 0
  for (const chunk of clean) {
    if (kept !== chunk.byteOffset) bytes.set(chunk, kept)
    kept += chunk.length
  }
  return bytes.subarray(0, kept)
}
// 只有经过上传校验、且与数据库中的大小和散列完全一致的文件才会送到浏览器。
export function imageMime(bytes: Uint8Array) {
  if (bytes[0] === 0xff) return 'image/jpeg'
  if (bytes[0] === 0x52) return 'image/webp'
  return 'image/png'
}
type FileRow={size:unknown;digest:unknown}
export async function imageResponse(store:ObjectStore|undefined,id:string,row:FileRow,attachment=false) {
  check(store,'私有文件存储未配置',503)
  const file=await store.get(id)
  check(file && file.byteLength===Number(row.size) && await digest(new Uint8Array(file))===row.digest,'文件未恢复或不可用',503)
  const mime = imageMime(new Uint8Array(file))
  const ext = mime === 'image/jpeg' ? 'jpg' : mime.slice(6)
  return new Response(file,{headers:{'content-type':mime,'x-content-type-options':'nosniff','cache-control':'private, no-store',
    vary:'Cookie, Authorization','content-security-policy':"default-src 'none'; sandbox",
    ...(attachment && {'content-disposition':'attachment; filename="screenshot-'+id+'.'+ext+'"'})}})
}
// 仅清理已确认失去引用的对象。数据库已经提交时，清理失败不能改变业务提交结果。
export async function discardObject(store: ObjectStore | undefined, id: string) {
  try {
    if (!store || !uid.test(id)) throw Error('Missing object store or invalid key')
    await store.delete(id)
  } catch {
    console.error('私有文件清理失败', id)
  }
}

export async function upload(db:RelationalDb,req:Request,store:ObjectStore|undefined, scope: Scope,
  authorize:(repo:Repo)=>Promise<string>, link:(repo:Repo,user:string,id:string,size:number,hash:string)=>void | Promise<string | undefined>) {
  const user=await readOnly(db,authorize,scope)
  check(store,'私有文件存储未配置',503)
  await throttle(db,'file-upload:'+user,12)
  await throttle(db,'file-upload-day:'+user,120,86_400_000)
  const bytes=await readImage(req),id=crypto.randomUUID(),hash=await digest(bytes)
  await store.put(id,bytes)
  let submitted = false
  try {
    const replaced = await access(db, async repo => {
      // 能再次进入回调，表明上一次尝试未提交。重新授权失败时应回收本次上传。
      submitted = false
      check(await authorize(repo)===user,'登录状态已变化',403)
      const prior = await link(repo,user,id,bytes.length,hash)
      submitted = true
      return prior
    }, scope)
    if (replaced && replaced !== id) await discardObject(store, replaced)
  } catch (error) {
    // D1 的批内断言能确认回滚。连接中断时提交状态未知，保留可能已被引用的文件。
    if (!submitted || error instanceof BatchConflict) await discardObject(store,id)
    throw error
  }
  return Response.json({id,size:bytes.length},{status:201})
}
