// No credential values belong in editor configuration or command arguments.
export function clientConfig(client, raw, tokenEnv='TENONBOX_TOKEN', alias='tenonbox') {
  if (!/^TENONBOX_TOKEN(?:_[A-Z0-9_]+)?$/.test(tokenEnv) || !/^[A-Za-z0-9_-]{1,50}$/.test(alias)) throw Error('Invalid profile or credential variable')
  const url = new URL(raw)
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
    !(url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname))))
    throw Error('Set an HTTPS origin (HTTP is allowed only on loopback).')
  const endpoint=url.origin+'/api/mcp'
  if(client==='codex') return '[mcp_servers.'+alias+']'+ '\nurl = '+JSON.stringify(endpoint)+'\nbearer_token_env_var = '+JSON.stringify(tokenEnv)+'\n'
  if (client!=='cursor' && client!=='claude') throw Error('Unknown editor')
  const server={...(client==='claude' && {type:'http'}),url:endpoint,headers:{Authorization:'Bearer '+('$'+'{'+(client==='claude'?'':'env:')+tokenEnv+'}')}}
  return JSON.stringify({mcpServers:{[alias]:server}},null,2)
}
