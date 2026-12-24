#!/usr/bin/env node
// Local profiles contain origins and environment variable names, never token values.
import {readFile} from 'node:fs/promises'
import {clientConfig} from '../src/contracts/mcp-client.mjs'
async function main([file,alias,command,name,...rest]) {
  if (!file || !alias || !['list','call','config'].includes(command)) throw Error('Usage: node cli/site-ops.mjs profiles.json ALIAS list | config claude|cursor|codex | call NAME [--commit IDEMPOTENCY_KEY]; JSON arguments on stdin.')
  const profiles=JSON.parse(await readFile(file,'utf8'))
  if (!profiles || !Object.hasOwn(profiles,alias)) throw Error('Unknown site alias')
  const {origin,tokenEnv}=profiles[alias]
  const snippet=clientConfig(command==='config'?name:'codex',origin,tokenEnv,alias)
  if (command==='config') {if(rest.length)throw Error('Unexpected argument'); console.log(snippet);return}
  if (!/^TENONBOX_TOKEN(?:_[A-Z0-9_]+)?$/.test(tokenEnv || '')) throw Error('Invalid tokenEnv in profile')
  const token=process.env[tokenEnv]
  if (!token || !/^[!-~]{8,512}$/.test(token)) throw Error('Missing or invalid profile credential')
  const request=async(path,options={})=>{
    const res=await fetch(new URL('/api/'+path,origin),{...options,redirect:'error',signal:AbortSignal.timeout(20_000),
      headers:{...options.headers,authorization:'Bearer '+token,accept:'application/json'}})
    if (!res.ok) throw Error('Site returned HTTP '+res.status+'; no automatic retry.')
    return res.json()
  }
  const tools=await request('operations')
  if (command==='list') {if(name || rest.length)throw Error('Unexpected argument');console.log(JSON.stringify(tools));return}
  const op=tools.find(o=>o.name===name)
  if (!op || (rest.length && (rest.length!==2 || rest[0]!=='--commit' || !op.write || !/^[!-~]{1,128}$/.test(rest[1])))) throw Error('Unknown tool or invalid commit options')
  const chunks=[];let size=0
  for await (const chunk of process.stdin){size+=chunk.length;if(size>256*1024)throw Error('Input too large');chunks.push(chunk)}
  const input=JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  if(!input || Array.isArray(input) || typeof input!=='object')throw Error('Expected JSON object')
  const result=await request('actions/'+encodeURIComponent(name),{method:'POST',body:JSON.stringify(input),headers:{
    'content-type':'application/json',...(op.write && (rest.length?{'idempotency-key':rest[1]}:{'x-preview':'true'}))}})
  console.log(JSON.stringify({site:alias,origin:new URL(origin).origin,result}))
}
main(process.argv.slice(2)).catch(err=>{ console.error(err instanceof SyntaxError?'Invalid JSON':err.message);process.exitCode=1 })
