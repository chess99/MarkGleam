import type { publicOrder } from './view.ts'

const text = {type:'string'}
const integer = {type:'integer'}
// 订单投影增减字段时强制同步公开接口。金额均为相应币种的最小单位。
const properties = {
  id:text, userId:text, planId:text, planName:text, amount:integer,
  cnyPrice:integer, credits:integer, interval:{enum:['once','month','year']},
  status:{enum:['pending','paid','refunded','canceled']}, currency:{enum:['USD','CNY']},
  createdAt:integer, paidAt:integer, refundedAt:integer, subscriptionId:text,
  periodStart:integer, periodEnd:integer, paymentProvider:text, paymentMode:{enum:['pc','h5']},
  paymentProcessing:{type:'boolean'}, manualRenewal:{type:'boolean'},
  promotion:{
    type:'object', additionalProperties:false, required:['code','basisPoints','listPrice'],
    properties:{code:text, basisPoints:integer, listPrice:integer, listCnyPrice:integer},
  },
} satisfies Record<keyof ReturnType<typeof publicOrder>, object>

export const orderOutput = {
  type:'object', additionalProperties:false, properties,
  required:['id','userId','planId','amount','credits','interval','status','currency','createdAt','manualRenewal'],
}
export const checkoutOutput = {
  type:'object', additionalProperties:false, required:['orderId','order'],
  properties:{orderId:text,order:orderOutput},
}
