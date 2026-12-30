import { AwsClient } from 'aws4fetch'
import { uid, imageLimit, imageMime, type FileStores, type ObjectStore } from './media-files.ts'

export type MediaS3Config={
  MEDIA_S3_ENDPOINT?:string; MEDIA_S3_REGION?:string; MEDIA_S3_ACCESS_KEY_ID?:string;
  MEDIA_S3_SECRET_ACCESS_KEY?:string; MEDIA_S3_SESSION_TOKEN?:string;
  MEDIA_S3_PUBLIC_BUCKET?:string; MEDIA_S3_PRIVATE_BUCKET?:string;
}
// Neither bucket may be public: article publication and ticket access are enforced by the app.
export function configuredFiles(env:MediaS3Config,mode:string,fallback:FileStores):FileStores {
  if (!Object.keys(env).some(k=>k.startsWith('MEDIA_S3_') && env[k as keyof MediaS3Config]))return fallback
  const {MEDIA_S3_ENDPOINT:endpoint,MEDIA_S3_REGION:region,MEDIA_S3_ACCESS_KEY_ID:accessKeyId,MEDIA_S3_SECRET_ACCESS_KEY:secretAccessKey,
    MEDIA_S3_PUBLIC_BUCKET:published,MEDIA_S3_PRIVATE_BUCKET:privateBucket}=env
  const bad=()=>{throw Error('Incomplete or invalid media S3 configuration')}
  if(!endpoint || !region || !accessKeyId || !secretAccessKey || !published || !privateBucket || published===privateBucket ||
    ![published,privateBucket].every(b=>/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(b) && !b.includes('..')) || !['sandbox','production'].includes(mode))return bad()
  const url=new URL(endpoint)
  if(url.username||url.password||url.pathname!=='/'||url.search||url.hash||
    (url.protocol!=='https:'&&!(mode==='sandbox'&&url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname))))return bad()
  const client=new AwsClient({service:'s3',region,accessKeyId,secretAccessKey,sessionToken:env.MEDIA_S3_SESSION_TOKEN,retries:0})
  function area(bucket:string,scope:string):ObjectStore {
    function path(id:string){if(!uid.test(id))throw Error('Invalid object ID');return url.origin+'/'+bucket+'/'+mode+'/'+scope+'/'+id}
    return {
      async put(id,bytes){const r=await fetch(await client.sign(path(id),{method:'PUT',body:bytes,headers:{'Content-Type':imageMime(bytes),'If-None-Match':'*'}}),{redirect:'error',signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('Private object storage write unavailable')},
      async delete(id) {
        const response = await fetch(await client.sign(path(id), {method:'DELETE'}), {redirect:'error',signal:AbortSignal.timeout(15000)})
        await response.body?.cancel()
        if (!response.ok && response.status !== 404) throw Error('Private object storage deletion unavailable')
      },
      async get(id){
        const r=await fetch(await client.sign(path(id)),{redirect:'error',signal:AbortSignal.timeout(15000)})
        if(r.status===404)return null
        if(!r.ok||!r.body||Number(r.headers.get('content-length'))>imageLimit)throw Error('Private object storage read unavailable')
        const reader=r.body.getReader(),chunks:Uint8Array<ArrayBuffer>[]=[];let n=0
        try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength
          if(n>imageLimit){await reader.cancel();throw Error('Private object too large')}chunks.push(new Uint8Array(value))}}
        finally{reader.releaseLock()}return new Blob(chunks).arrayBuffer()
      },
    }
  }
  return {blog:area(published,'journal'),tickets:area(privateBucket,'tickets'),avatars:area(privateBucket,'avatars'),presets:area(privateBucket,'presets')}
}
