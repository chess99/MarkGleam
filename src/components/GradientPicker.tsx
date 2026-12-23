import { useStylePreview } from '../lib/stylePreview'
import { gradient, gradients } from '../data/creator'
import { localize } from '../lib/copy'
import { useAppStore } from '../store'
import { useAccount } from './AccountProvider'
import { ProBadge } from './ProBadge'

export function GradientPicker() {
  const locale = useAppStore((s) => s.locale)
  const canvas = useAppStore((s) => s.canvas)
  const updateCanvas = useAppStore((s) => s.updateCanvas)
  const { membership } = useAccount()
  const pro = membership?.plan === 'pro'
  const trial = useStylePreview()
  const update = pro ? updateCanvas : useStylePreview.setState
  const settings = pro ? canvas : trial
  const l = localize(locale)
  const selected = settings.gradient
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
            style={{ background: gradient(index, settings.gradientAngle) }}
            onClick={() => update({ gradient: index })}
          />
        ))}
      </div>
      {selected !== undefined && (
        <>
          <label>
            {l('角度', 'Angle', '角度')} · {settings.gradientAngle ?? 135}°
            <input
              type="range"
              min="0"
              max="360"
              value={settings.gradientAngle ?? 135}
              onChange={(e) => update({ gradientAngle: Number(e.target.value) })}
            />
          </label>
          <label>
            {l('浓度', 'Intensity', '濃さ')} · {settings.gradientStrength ?? 30}%
            <input
              type="range"
              min="5"
              max="55"
              value={settings.gradientStrength ?? 30}
              onChange={(e) => update({ gradientStrength: Number(e.target.value) })}
            />
          </label>
        </>
      )}
    </div>
  )
}
