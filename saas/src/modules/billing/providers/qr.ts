import qrcode from 'qrcode-generator'

// Native 链接由微信返回，已在入口校验为 ASCII URI。自动选择二维码版本和掩码，保留四格静区。
export function paymentQR(input: string) {
  const code = qrcode(0, 'M')
  code.addData(input, 'Byte')
  code.make()
  const svg = code.createSvgTag({ cellSize: 1, margin: 4, scalable: true })
  return 'data:image/svg+xml;base64,' + btoa(svg)
}
