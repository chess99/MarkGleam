import encode from '@jsquash/webp/encode.js'

// WebKit 没有原生编码器时才会加载本线程。只接收本地画布像素。
self.onmessage = async (event: MessageEvent<{ pixels: ImageData; quality: number }>) => {
  try {
    const { pixels, quality } = event.data
    const bytes = await encode(pixels, { quality: Math.round(quality * 100) })
    self.postMessage(bytes, { transfer: [bytes] })
  } catch {
    self.postMessage(null)
  }
}
