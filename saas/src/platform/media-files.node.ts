import { mkdir, readFile, realpath, unlink, writeFile } from 'node:fs/promises'
import { relative, resolve, isAbsolute } from 'node:path'
import { uid, type FileStores, type ObjectStore } from './media-files.ts'

export function localFiles(directory:string, mode:string):FileStores {
  const area=(kind:string):ObjectStore=>{
    async function path(id:string,create:boolean){
      if(!uid.test(id))throw Error('Invalid object ID')
      const dir=resolve(directory,'private-media',mode,kind)
      if(create)await mkdir(dir,{recursive:true,mode:0o700})
      const absolute=await realpath(dir)
      for(const publicDir of ['public','.output','.output-worker','src','dist']){
        const root=await realpath(resolve(publicDir)).catch(()=>resolve(publicDir)), rel=relative(root,absolute)
        if(!rel || (!rel.startsWith('..')&&!isAbsolute(rel)))throw Error('Private file directory is public')
      }
      return resolve(absolute,id)
    }
    return {async put(id,bytes){await writeFile(await path(id,true),bytes,{flag:'wx',mode:0o600})},
      async delete(id) {
        try { await unlink(await path(id,false)) }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
      },
      async get(id){try{const buf=await readFile(await path(id,false));return Uint8Array.from(buf).buffer}
      catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e}}}
  }
  return {blog:area('journal'),tickets:area('tickets'),avatars:area('avatars'),presets:area('presets')}
}
