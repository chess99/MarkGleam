// 不支持的 MIME 类型会静默回退成 PNG，先检查浏览器返回的真实类型。
export async function encodeWebp(canvas: HTMLCanvasElement, quality: number) {
  const native = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/webp', quality),
  )
  if (native?.type === 'image/webp') return native
  const pixels = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height)
  if (!pixels) throw new Error('Unable to read exported image')
  const worker = new Worker(new URL('./webp.worker.ts', import.meta.url), { type: 'module' })
  try {
    const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
      const fail = () => reject(new Error('WebP encoding failed'))
      worker.onerror = worker.onmessageerror = fail
      worker.onmessage = ({ data }) => (data instanceof ArrayBuffer ? resolve(data) : fail())
      worker.postMessage({ pixels, quality }, [pixels.data.buffer])
    })
    return new Blob([bytes], { type: 'image/webp' })
  } finally {
    worker.terminate()
  }
}
