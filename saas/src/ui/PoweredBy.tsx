import product from '../product.json' with { type: 'json' }

export function PoweredBy({ className }: { className: string }) {
  if (!('showPoweredBy' in product) || product.showPoweredBy !== true) return null
  return (
    <a
      className={className}
      href="https://github.com/chess99/TenonBox"
      target="_blank"
      rel="noopener noreferrer nofollow"
      lang="en"
    >
      Powered by TenonBox
    </a>
  )
}
