import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import hljs from 'highlight.js/lib/core'
import js from 'highlight.js/lib/languages/javascript'
import ts from 'highlight.js/lib/languages/typescript'
import python from 'highlight.js/lib/languages/python'
import json from 'highlight.js/lib/languages/json'
import bash from 'highlight.js/lib/languages/bash'
import sql from 'highlight.js/lib/languages/sql'
import { Copy } from '../../../ui/common'

for (const [name, grammar] of Object.entries({javascript:js, typescript:ts, python, json, bash, sql})) hljs.registerLanguage(name,grammar)

export default function RichAnswer({text}: {text:string}) {
  return <div className="min-w-0 space-y-3 wrap-anywhere leading-relaxed [&_ol]:list-decimal [&_ul]:list-disc [&_ul]:ps-5 [&_ol]:ps-5 [&_code]:text-sm [&_blockquote]:border-s-2 [&_blockquote]:ps-3 [&_h2]:font-bold [&_h3]:font-semibold [&_a]:underline">
    <Markdown skipHtml remarkPlugins={[gfm]} allowedElements={['p','h1','h2','h3','h4','ul','ol','li','em','strong','del','pre','code','blockquote','br','hr','a','img','table','thead','tbody','td','th','tr']}
      urlTransform={v=>{try {const u=new URL(v);return u.protocol==='https:' && !u.username && !u.password ? u.href:''}catch{return ''}}}
      components={{h1:({children})=><h2>{children}</h2>, img:({alt})=><span>{alt}</span>,
        a:({children,href})=>href ? <a href={href} rel="noreferrer noopener nofollow">{children}</a> : <>{children}</>,
        table:({children})=><div className="max-w-full overflow-x-auto"><table className="w-full border-collapse text-start [&_td]:border [&_td]:p-2 [&_th]:border [&_th]:bg-muted [&_th]:p-2">{children}</table></div>,
        pre:({node,children})=>{
          const block=node?.children[0]
          if(block?.type!=='element' || block.tagName!=='code')return <pre>{children}</pre>
          const raw=block.children.map(v=>v.type==='text'?v.value:'').join('')
          const label=(Array.isArray(block.properties.className)?block.properties.className:[]).map(String)
            .find(v=>/^language-[a-zA-Z0-9_+-]{1,24}$/.test(v))?.slice(9)
          // Only the escaped output of bundled highlight.js grammars enters this markup.
          const colored=label && raw.length<=16_000 && hljs.getLanguage(label) ? hljs.highlight(raw,{language:label,ignoreIllegals:true}).value : undefined
          return <div className="min-w-0 rounded-control bg-muted p-3"><div className="flex items-center justify-between text-xs text-muted-foreground"><span>{label}</span><Copy value={raw}/></div>
            <pre className="overflow-x-auto [&_.hljs-keyword]:text-accent-foreground [&_.hljs-string]:text-emerald-700 dark:[&_.hljs-string]:text-emerald-300 [&_.hljs-comment]:text-muted-foreground [&_.hljs-number]:font-semibold">{colored ? <code dangerouslySetInnerHTML={{__html:colored}}/> : <code>{raw}</code>}</pre></div>
        }}}>{text}</Markdown>
  </div>
}
