import { image } from "../../../domain/art.ts"
import type { Task } from './model.ts'

function seedOf(prompt: string) {
  let seed = 7
  for (const c of prompt) seed = Math.imul(seed ^ c.codePointAt(0)!, 16777619) >>> 0
  return seed
}

// 3 秒单声道 PCM 乐句，提示词决定五声音阶的琶音顺序。
function chime(seed: number) {
  const rate = 12000
  const length = rate * 3
  const bytes = new Uint8Array(44 + length * 2)
  const data = new DataView(bytes.buffer)
  const label = (i: number, text: string) => bytes.set(new TextEncoder().encode(text), i)
  label(0, "RIFF")
  data.setUint32(4, bytes.length - 8, true)
  label(8, "WAVEfmt ")
  data.setUint32(16, 16, true)
  data.setUint16(20, 1, true)
  data.setUint16(22, 1, true)
  data.setUint32(24, rate, true)
  data.setUint32(28, rate * 2, true)
  data.setUint16(32, 2, true)
  data.setUint16(34, 16, true)
  label(36, "data")
  data.setUint32(40, length * 2, true)
  const tones = [220, 246.94, 293.66, 329.63, 392, 440, 493.88, 587.33]
  for (let beat = 0; beat < 8; beat++) {
    const wave = 2 * Math.PI * tones[(seed >>> (beat * 4)) % tones.length]
    for (let i = 0; i < length / 8; i++) {
      const t = i / rate
      const env = Math.min(1, t * 100, (3 / 8 - t) * 50) * Math.exp(-6 * t)
      const sample = env * (Math.sin(wave * t) + 0.25 * Math.sin(2 * wave * t))
      data.setInt16(44 + 2 * (beat * length / 8 + i), sample * 18000, true)
    }
  }
  return bytes
}

function orbit(seed: number) {
  const rings = Array.from({ length: 24 }, (_, i) => {
    const r = 55 + i * 9
    const hue = (seed + i * 5) % 360
    return `<g transform="rotate(${i * 7})"><ellipse rx="${r}" ry="${r * .42}" stroke="hsl(${hue},75%,68%)" fill="none" stroke-width="3">
      <animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="${8 + i * .6}s" repeatCount="indefinite"/>
    </ellipse></g>`
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="600" viewBox="0 0 960 600">
    <rect width="960" height="600" fill="#19182b"/><g transform="translate(480 300)">${rings.join("")}</g></svg>`
}

export function mediaType(task: Task) {
  if (task.status !== "succeeded" || task.output !== undefined || task.provider || task.conversationId) return
  if (task.kind === "music") return "wav"
  if (task.kind === "image" || task.kind === "video") return "svg"
}

export function media(task: Task) {
  if (task.kind === "image") return image(task.prompt, task.style)
  const seed = seedOf(task.prompt)
  return task.kind === "video" ? orbit(seed) : chime(seed)
}

// 列表只投影地址。沙盒文本直接展示，外部服务已保存的结果原样返回。
export function render(task: Task) {
  const { holds, dispatchedAt, nextPollAt, predictionId, pollingAt, ...publicTask } = task
  if (task.status !== "succeeded" || task.output !== undefined) return publicTask
  const ext = mediaType(task)
  if (ext) publicTask.output = `/api/tasks/${task.id}/media.${ext}`
  if (task.kind !== "text") return publicTask
  const { prompt } = task
  const seed = seedOf(prompt)
  const place = ["雾里的车站", "山顶的旧书店", "临海的栈桥", "雨后的庭院"][seed % 4]
  const light = ["一盏橘色的灯", "窗沿的一线月光", "云层间的金边", "水面摇晃的光斑"][(seed >> 4) & 3]
  publicTask.output = `《${prompt}》\n\n傍晚，我在${place}停下脚步。\n${light}，把这一天折成一张薄薄的明信片。\n地址栏里，我只写下了你的名字。`
  return publicTask
}
