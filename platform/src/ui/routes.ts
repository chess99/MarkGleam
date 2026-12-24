import { enabled, type Feature } from '../product'

const sections: Record<string, Feature> = {
  '/': 'ai', // @only ai
  '/create': 'ai', // @only ai
  '/chat': 'ai', // @only ai
  '/studio': 'ai', // @only ai
  '/billing': 'billing', // @only billing
  '/pricing': 'billing', // @only billing
  '/showcase': 'showcase', // @only showcase
  '/rewards': 'affiliate', // @only affiliate
  '/support': 'support', // @only support
  '/keys': 'agents', // @only agents
  '/api-explorer': 'agents', // @only agents
  '/cases': 'content', // @only content
  '/blog': 'content', // @only content
}
export function visible(path: string) {
  const feature = sections[path.startsWith('/blog/') ? '/blog' : path]
  return !feature || enabled(feature)
}

export const auth = ['/register', '/login', '/forgot', '/reset', '/verify']
export const profile = [
  '/account', '/settings', '/inbox',
  '/keys', // @only agents
  '/rewards', // @only affiliate
  '/support', // @only support
]
export const restricted = [
  ...profile, '/admin',
  '/studio', // @only ai
  '/billing', // @only billing
]

export function interactivePath(path: string) {
  return visible(path) && (auth.includes(path) || restricted.includes(path) ||
    path === '/create' || // @only ai
    path === '/chat' || // @only ai
    path === '/api-explorer' || // @only agents
    false)
}
