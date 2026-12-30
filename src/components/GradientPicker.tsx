import { gradient, gradients } from '../data/creator'
import { localize } from '../lib/copy'
import { useAppStore } from '../store'
import type { CanvasGrain, CardSurfaceStyle } from '../types'
import { useAccount } from './AccountProvider'
import { Field } from './Field'
import { ProBadge } from './ProBadge'

export function GradientPicker() {
  const locale = useAppStore((s) => s.locale)
  const canvas = useAppStore((s) => s.canvas)
  const proPreviewSuppressed = useAppStore((s) => s.proPreviewSuppressed)
  const updateCanvas = useAppStore((s) => s.updateCanvas)
  const { pro } = useAccount()
  const l = localize(locale)
  const suppressed = !pro && proPreviewSuppressed
  const selected = suppressed ? undefined : canvas.gradient
  const framed = suppressed ? false : Boolean(canvas.backdropFrame)
  const grain: CanvasGrain = suppressed ? 'none' : (canvas.grain ?? 'none')

  return (
    <div className="gradient-picker">
      <div className="mode-title">
        {l('弥散光影背景', 'Mesh backdrops', 'メッシュ背景')}
        {!pro && <ProBadge locale={locale} />}
        {selected !== undefined && (
          <button type="button" onClick={() => updateCanvas({ gradient: undefined })}>
            {l('移除', 'Remove', '解除')}
          </button>
        )}
      </div>
      <div className="gradient-grid">
        {gradients.map(([name], index) => (
          <button
            key={name}
            type="button"
            title={name}
            aria-label={name}
            disabled={canvas.transparent}
            aria-pressed={selected === index}
            style={{ background: gradient(index, canvas.gradientAngle) }}
            onClick={() => updateCanvas({ gradient: index })}
          />
        ))}
      </div>
      {selected !== undefined && (
        <>
          <label>
            {l('光影角度', 'Angle', '角度')} · {canvas.gradientAngle ?? 135}°
            <input
              type="range"
              min="0"
              max="360"
              value={canvas.gradientAngle ?? 135}
              onChange={(e) => updateCanvas({ gradientAngle: Number(e.target.value) })}
            />
          </label>
          {!framed && (
            <label>
              {l('背景浓度', 'Intensity', '濃さ')} · {canvas.gradientStrength ?? 45}%
              <input
                type="range"
                min="10"
                max="100"
                value={canvas.gradientStrength ?? 45}
                onChange={(e) =>
                  updateCanvas({ gradientStrength: Number(e.target.value) })
                }
              />
            </label>
          )}
        </>
      )}

      <label className="toggle-row backdrop-frame-toggle">
        <span>
          {l('装裱卡片模式', 'Framed card', 'カード装丁')}
          {!pro && <ProBadge locale={locale} />}
        </span>
        <input
          type="checkbox"
          disabled={canvas.transparent}
          checked={framed}
          onChange={(e) => updateCanvas({ backdropFrame: e.target.checked })}
        />
      </label>

      {framed && !canvas.transparent && (
        <div className="frame-controls">
          <Field
            label={l('外框边距', 'Frame padding', '外枠余白')}
            value={`${canvas.framePadding ?? 48}px`}
          >
            <input
              type="range"
              min="24"
              max="96"
              value={canvas.framePadding ?? 48}
              onChange={(e) =>
                updateCanvas({ framePadding: Number(e.target.value) })
              }
            />
          </Field>
          <Field label={l('卡片质感', 'Card surface', 'カード質感')}>
            <div className="segmented">
              {(
                [
                  ['solid', l('实体纸面', 'Solid', '紙面')],
                  ['glass', l('柔和磨砂', 'Frosted', 'すりガラス')],
                ] as const
              ).map(([style, label]) => (
                <button
                  key={style}
                  type="button"
                  className={(canvas.cardSurface ?? 'solid') === style ? 'active' : ''}
                  aria-pressed={(canvas.cardSurface ?? 'solid') === style}
                  onClick={() =>
                    updateCanvas({ cardSurface: style as CardSurfaceStyle })
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          </Field>
        </div>
      )}

      <Field label={l('质感纹理', 'Texture grain', '質感ノイズ')}>
        <div className="segmented">
          {(
            [
              ['none', l('无', 'None', 'なし')],
              ['paper', l('细纸纹', 'Paper', '和紙')],
              ['film', l('胶片', 'Film', 'フィルム')],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              disabled={canvas.transparent}
              className={grain === id ? 'active' : ''}
              aria-pressed={grain === id}
              onClick={() => updateCanvas({ grain: id })}
            >
              {label}
            </button>
          ))}
        </div>
      </Field>
    </div>
  )
}
