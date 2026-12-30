import pkg from '../../package.json' with { type: 'json' }
import { approval, preview } from '../contracts/action-results.ts'
import { siteCookieName } from '../contracts/site-origin.ts'
import { enabled, product } from '../product.ts'
import { available } from './features.ts'
import { operations } from '../domain/index.ts'

const json = (schema: object) => ({'application/json': {schema}})
const errorResponse = { $ref:'#/components/responses/ActionError' }
const error = {
  type:'object', required:['error'],
  properties:{error:{type:'string'}, errorCode:{type:'string'}, retryAfter:{type:'integer'}},
}

export function openapi(origin: URL) {
  const agents = enabled('agents')
  const name = origin.protocol === 'https:' ? '__Secure-better-auth.session_token' : 'better-auth.session_token'
  const securitySchemes = {
    session:{type:'apiKey', in:'cookie', name:siteCookieName(origin,name), description:'网页登录会话。写入和查询使用同源 POST。'},
    ...(agents && {bearer:{type:'http', scheme:'bearer',description:'使用具有相应操作权限的令牌。'}}),
  }
  const paths = Object.fromEntries(operations.filter(v => available(v.name) && v.role !== 'system').map(v => {
    const token = agents && !v.browserOnly
    const needsApproval = token && !!v.approval
    const outcomes = [
      v.outputSchema ?? {type:'object'},
      { $ref:'#/components/schemas/Preview' },
      ...(needsApproval ? [{ $ref:'#/components/schemas/Approval' }] : []),
    ]
    return ['/api/actions/' + v.name, {
      post: {
        operationId:v.name, summary:v.description,
        'x-role':v.name === 'my.agents' && !product.personalApiKeys ? 'admin' : v.role, 'x-write':v.write, 'x-browser-only':!token, 'x-requires-approval':needsApproval,
        security:[{session:[]}, ...(token ? [{bearer:[]}] : [])],
        parameters: [
          ...(v.write ? [{
            name:'Idempotency-Key', in:'header', required:false,
            description:'实际写入必须提供。预览时可省略。重试同一请求时复用原键。',
            schema:{type:'string', minLength:1, maxLength:128, pattern:'^[!-~]+$'},
          }] : []),
          {name:'X-Preview',in:'header',description:'设为 true 只执行预览，不保存修改。',schema:{type:'boolean'}},
        ],
        requestBody:{required:true,content:json(v.schema)},
        responses:{
          '200':{description:needsApproval ? '执行结果、预览或待审批申请' : '执行结果或预览',content:json({anyOf:outcomes})},
          '400':errorResponse, '401':errorResponse, '403':errorResponse, '404':errorResponse,
          '409':errorResponse, '429':errorResponse, default:errorResponse,
        },
      },
    }]
  }))
  return Response.json({
    openapi:'3.1.0', info:{title:product.brand,version:pkg.version}, paths,
    components:{
      securitySchemes,
      schemas:{Preview:preview, ...(agents && {Approval:approval}), ActionError:error},
      responses:{ActionError:{description:'请求未完成。检查状态码和错误信息。',content:json({$ref:'#/components/schemas/ActionError'})}},
    },
  })
}
