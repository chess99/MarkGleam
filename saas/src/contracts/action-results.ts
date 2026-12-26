export const approval = {
  type:'object', required:['approvalId','status'], additionalProperties:false,
  properties:{approvalId:{type:'string'},status:{const:'pending'}},
}
export const preview = {
  type:'object', required:['preview','approval','result'],
  properties:{preview:{const:true},approval:{type:'boolean'},result:{},quote:{type:'object'}},
}
