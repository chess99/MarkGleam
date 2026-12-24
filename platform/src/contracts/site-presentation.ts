// This allowlist contains public browser identifiers only; service secrets never enter the CMS.
export type Theme = 'light' | 'dark' | 'system'
export type DiscoveryLocale = 'en' | 'zh-CN'
export const styleDefaults = { palette:'vermilion', font:'humanist', textScale:'standard', navigation:'header' } as const
export type Appearance = { palette:'vermilion'|'cobalt'|'forest'; font:'humanist'|'system'|'editorial'; textScale:'standard'|'large'|'compact'; navigation:'header'|'side' }
export const surfaceDefaults = { journalVisible:true, showcaseVisible:true, chatVisible:true, explorerVisible:true }
export const integrationDefaults = { ga4Id:'', plausibleDomain:'', plausibleOrigin:'https://plausible.io', clarityId:'', adsenseId:'', adsCmpId:'', crispId:'', tawkPath:'' }
export type Integrations = typeof integrationDefaults
export type Surfaces = typeof surfaceDefaults
export function surfaceVisible(path:string, site:Partial<Surfaces>) {
  if (path==='/blog' || path.startsWith('/blog/') || path==='/cases') return site.journalVisible!==false
  if (path==='/showcase') return site.showcaseVisible!==false
  if (path==='/chat') return site.chatVisible!==false
  if (path==='/api-explorer') return site.explorerVisible!==false
  return true
}
export type SitePresentation = Appearance & Surfaces & Integrations & {
  brand:string; brandZh:string; defaultTheme:Theme; discoveryLocale:DiscoveryLocale
  noticeLive:boolean; noticeEn:string; noticeZh:string; listPageSize:10|20|40
}
export type PublicSite = Pick<SitePresentation,'brand'|'brandZh'|'defaultTheme'|'discoveryLocale'> & Appearance & Surfaces & {
  integrations?:Integrations; notice?:{en:string;zh:string}
}
export type SiteEditor = {revision:number; values:SitePresentation; defaults:SitePresentation}
