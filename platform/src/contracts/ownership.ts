export type OwnershipTier = 'starter' | 'generated' | 'managed' | 'user'

export const starterFiles = [
  'src/product.json', 'src/ui/site.json', 'public/tenon.svg', 'public/social.svg', 'README.md',
] as const
export const generatedFiles = ['.github/workflows/verify.yml', 'wrangler.jsonc', '.tenonbox.json'] as const

export function fileOwnership(path: string, distributed: Set<string>): OwnershipTier {
  if ((starterFiles as readonly string[]).includes(path)) return 'starter'
  if ((generatedFiles as readonly string[]).includes(path)) return 'generated'
  if (distributed.has(path)) return 'managed'
  return 'user'
}
