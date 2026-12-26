export const api = 'admin/cloudflare'
export type Service = 'email' | 'r2'
export type Action = 'start' | 'manual' | 'finish' | 'test' | 'disconnect' | 'cancel'
type Connection = {
  version: string
  method: string
  createdAt: number
  from?: string
  bucket?: string
  prefix?: string
  domain?: string
  siteFiles?: boolean
}
export type Profile = {
  service: Service
  method?: 'oauth' | 'broker'
  broker?: string
  pending: boolean
  locked: boolean
  callback: string
  sender?: string
  siteFilesLocked: boolean
  connection?: Connection
}
