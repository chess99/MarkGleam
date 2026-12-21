import { useState } from 'react'
import { gradient, gradients } from '../data/creator'
import { localize } from '../lib/copy'
import { useAppStore } from '../store'
import { useAccount } from './AccountProvider'
import { ProBadge } from './ProBadge'
import { ProDialog } from './ProDialog'

export function GradientPicker() {
  const locale = useAppStore((s) => s.locale)
  const canvas = useAppStore((s) => s.canvas)
  const update = useAppStore((s) => s.updateCanvas)
  const { membership } = useAccount()
  const pro = membership?.plan === 'pro'
  const [locked, setLocked] = useState(false)
  const l = localize(locale)
  const selected = pro ? canvas.gradient : undefined
  return (
    <div className="gradient-picker">
      <div className="mode-title">
        {l('渐变背景', 'Gradients', 'グラデーション')}
        {!pro && <ProBadge locale={locale} />}
        {selected !== undefined && (
          <button type="button" onClick={() => update({ gradient: undefined })}>
            {l('移除', 'Remove', '解除')}
          </button>
        )}
      </div>
      <div className="gradient-grid">
        {gradients.map(([name], index) => (
          <button
            key={name}
            title={name}
            aria-label={name}
            disabled={canvas.transparent}
            aria-pressed={selected === index}
            style={{ background: gradient(index, canvas.gradientAngle) }}
            onClick={() => (pro ? update({ gradient: index }) : setLocked(true))}
          />
        ))}
      </div>
      {selected !== undefined && (
        <>
          <label>
            {l('角度', 'Angle', '角度')} · {canvas.gradientAngle ?? 135}°
            <input
              type="range"
              min="0"
              max="360"
              value={canvas.gradientAngle ?? 135}
              onChange={(e) => update({ gradientAngle: Number(e.target.value) })}
            />
          </label>
          <label>
            {l('浓度', 'Intensity', '濃さ')} · {canvas.gradientStrength ?? 30}%
            <input
              type="range"
              min="5"
              max="55"
              value={canvas.gradientStrength ?? 30}
              onChange={(e) => update({ gradientStrength: Number(e.target.value) })}
            />
          </label>
        </>
      )}
      {locked && <ProDialog onClose={() => setLocked(false)} />}
    </div>
  )
}
