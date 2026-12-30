import { defaultBackgroundEffect } from '../lib/backgroundFade'
import { localize } from '../lib/copy'
import { useAppStore } from '../store'
import type {
  BackgroundImageConfig,
  BgFadeMode,
  BgFeatherEdges,
  BgFeatherShape,
  BgGradientType,
  BgLocalShape,
  BgSectorDirection,
} from '../types'
import { useAccount } from './AccountProvider'
import { Field } from './Field'
import { ProBadge } from './ProBadge'

const opacityPresets = [25, 50, 75, 100] as const

export function BackgroundImageStudio() {
  const locale = useAppStore((s) => s.locale)
  const canvas = useAppStore((s) => s.canvas)
  const proPreviewSuppressed = useAppStore((s) => s.proPreviewSuppressed)
  const updateCanvas = useAppStore((s) => s.updateCanvas)
  const { pro } = useAccount()
  const l = localize(locale)

  if (!canvas.backgroundAssetId || canvas.transparent) return null

  const effect: BackgroundImageConfig = {
    ...defaultBackgroundEffect,
    ...canvas.backgroundEffect,
  }
  const activeMode: BgFadeMode =
    !pro && proPreviewSuppressed ? 'overall' : effect.mode

  const patch = (next: Partial<BackgroundImageConfig>) =>
    updateCanvas({
      backgroundEffect: { ...effect, ...next },
    })

  const modes: { id: BgFadeMode; label: string; isPro?: boolean }[] = [
    { id: 'overall', label: l('整体透明', 'Overall', '全体透過') },
    { id: 'gradient', label: l('方向渐隐', 'Gradient', 'グラデ透過'), isPro: true },
    { id: 'feather', label: l('边缘羽化', 'Feather', '縁ぼかし'), isPro: true },
    { id: 'local', label: l('局部渐隐', 'Local', '部分透過'), isPro: true },
  ]

  return (
    <div className="bg-studio">
      <div className="mode-title">
        {l('背景图精修', 'Image fade studio', '背景フェード加工')}
      </div>

      <div className="bg-mode-grid" role="group" aria-label={l('渐隐模式', 'Fade mode', 'フェードモード')}>
        {modes.map((item) => (
          <button
            key={item.id}
            type="button"
            className={activeMode === item.id ? 'active' : ''}
            aria-pressed={activeMode === item.id}
            onClick={() => {
              if (item.isPro && proPreviewSuppressed) {
                useAppStore.getState().setProPreviewSuppressed(false)
              }
              patch({ mode: item.id })
            }}
          >
            <span>{item.label}</span>
            {item.isPro && !pro && <ProBadge locale={locale} />}
          </button>
        ))}
      </div>

      {activeMode === 'overall' && (
        <div className="bg-studio-panel">
          <Field label={l('不透明度', 'Opacity', '不透明度')} value={`${effect.opacity}%`}>
            <input
              type="range"
              min="0"
              max="100"
              value={effect.opacity}
              onChange={(e) => patch({ opacity: Number(e.target.value) })}
            />
          </Field>
          <div className="bg-quick-chips">
            {opacityPresets.map((val) => (
              <button
                key={val}
                type="button"
                className={effect.opacity === val ? 'active' : ''}
                onClick={() => patch({ opacity: val })}
              >
                {val}%
              </button>
            ))}
          </div>
        </div>
      )}

      {activeMode === 'gradient' && (
        <div className="bg-studio-panel">
          <Field label={l('渐隐形状', 'Gradient type', '形状')}>
            <div className="segmented">
              {(
                [
                  ['linear', l('线性', 'Linear', '線形')],
                  ['radial', l('径向', 'Radial', '放射')],
                  ['sector', l('扇形', 'Sector', '扇形')],
                ] as const
              ).map(([type, label]) => (
                <button
                  key={type}
                  type="button"
                  className={effect.gradientType === type ? 'active' : ''}
                  aria-pressed={effect.gradientType === type}
                  onClick={() => patch({ gradientType: type as BgGradientType })}
                >
                  {label}
                </button>
              ))}
            </div>
          </Field>

          {effect.gradientType === 'linear' && (
            <>
              <div className="bg-quick-chips bg-dir-chips">
                {(
                  [
                    [0, '→'],
                    [180, '←'],
                    [90, '↓'],
                    [270, '↑'],
                    [45, '↘'],
                    [315, '↗'],
                  ] as const
                ).map(([deg, symbol]) => (
                  <button
                    key={deg}
                    type="button"
                    aria-label={`${deg}°`}
                    className={effect.angle === deg ? 'active' : ''}
                    onClick={() => patch({ angle: deg })}
                  >
                    {symbol}
                  </button>
                ))}
              </div>
              <Field label={l('角度', 'Angle', '角度')} value={`${effect.angle}°`}>
                <input
                  type="range"
                  min="0"
                  max="359"
                  value={effect.angle}
                  onChange={(e) => patch({ angle: Number(e.target.value) })}
                />
              </Field>
            </>
          )}

          {effect.gradientType === 'sector' && (
            <>
              <Field label={l('扇形方向', 'Direction', '方向')}>
                <div className="segmented">
                  {(
                    [
                      ['around', l('环绕', 'Around', '回転')],
                      ['outward', l('向外', 'Outward', '外側へ')],
                    ] as const
                  ).map(([dir, label]) => (
                    <button
                      key={dir}
                      type="button"
                      className={effect.sectorDirection === dir ? 'active' : ''}
                      onClick={() =>
                        patch({ sectorDirection: dir as BgSectorDirection })
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </Field>
              <Field label={l('角度', 'Angle', '角度')} value={`${effect.angle}°`}>
                <input
                  type="range"
                  min="0"
                  max="359"
                  value={effect.angle}
                  onChange={(e) => patch({ angle: Number(e.target.value) })}
                />
              </Field>
            </>
          )}

          {(effect.gradientType === 'radial' || effect.gradientType === 'sector') && (
            <>
              <Field label={l('中心 X', 'Center X', '中心 X')} value={`${effect.centerX}%`}>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={effect.centerX}
                  onChange={(e) => patch({ centerX: Number(e.target.value) })}
                />
              </Field>
              <Field label={l('中心 Y', 'Center Y', '中心 Y')} value={`${effect.centerY}%`}>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={effect.centerY}
                  onChange={(e) => patch({ centerY: Number(e.target.value) })}
                />
              </Field>
            </>
          )}

          <Field label={l('起始位置', 'Fade start', '開始位置')} value={`${effect.fadeStart}%`}>
            <input
              type="range"
              min="0"
              max="98"
              value={effect.fadeStart}
              onChange={(e) =>
                patch({
                  fadeStart: Math.min(Number(e.target.value), effect.fadeEnd - 2),
                })
              }
            />
          </Field>
          <Field label={l('结束位置', 'Fade end', '終了位置')} value={`${effect.fadeEnd}%`}>
            <input
              type="range"
              min="2"
              max="100"
              value={effect.fadeEnd}
              onChange={(e) =>
                patch({
                  fadeEnd: Math.max(Number(e.target.value), effect.fadeStart + 2),
                })
              }
            />
          </Field>
          <Field
            label={l('最低不透明度', 'Min opacity', '最小不透明度')}
            value={`${effect.minOpacity}%`}
          >
            <input
              type="range"
              min="0"
              max="100"
              value={effect.minOpacity}
              onChange={(e) => patch({ minOpacity: Number(e.target.value) })}
            />
          </Field>
          <label className="toggle-row">
            <span>{l('反转渐隐方向', 'Reverse fade', '方向を反転')}</span>
            <input
              type="checkbox"
              checked={effect.reverse}
              onChange={(e) => patch({ reverse: e.target.checked })}
            />
          </label>
        </div>
      )}

      {activeMode === 'feather' && (
        <div className="bg-studio-panel">
          <Field label={l('羽化形状', 'Feather shape', '形状')}>
            <div className="segmented">
              {(
                [
                  ['rect', l('矩形边缘', 'Edges', '矩形')],
                  ['ellipse', l('椭圆聚焦', 'Ellipse', '楕円')],
                ] as const
              ).map(([shape, label]) => (
                <button
                  key={shape}
                  type="button"
                  className={effect.featherShape === shape ? 'active' : ''}
                  onClick={() => patch({ featherShape: shape as BgFeatherShape })}
                >
                  {label}
                </button>
              ))}
            </div>
          </Field>

          {effect.featherShape === 'rect' && (
            <Field label={l('羽化边', 'Edges', '対象辺')}>
              <select
                value={effect.featherEdges}
                onChange={(e) =>
                  patch({ featherEdges: e.target.value as BgFeatherEdges })
                }
              >
                <option value="all">{l('四周', 'All sides', '四辺すべて')}</option>
                <option value="lr">{l('左右', 'Left & right', '左右')}</option>
                <option value="tb">{l('上下', 'Top & bottom', '上下')}</option>
                <option value="top">{l('仅顶部', 'Top only', '上のみ')}</option>
                <option value="bottom">{l('仅底部', 'Bottom only', '下のみ')}</option>
                <option value="left">{l('仅左侧', 'Left only', '左のみ')}</option>
                <option value="right">{l('仅右侧', 'Right only', '右のみ')}</option>
              </select>
            </Field>
          )}

          <Field
            label={l('羽化宽度', 'Feather width', 'ぼかし幅')}
            value={`${effect.featherWidth}%`}
          >
            <input
              type="range"
              min="2"
              max="50"
              value={effect.featherWidth}
              onChange={(e) => patch({ featherWidth: Number(e.target.value) })}
            />
          </Field>
          <Field
            label={l('柔和度', 'Softness', '柔らかさ')}
            value={`${effect.featherSoftness}%`}
          >
            <input
              type="range"
              min="10"
              max="100"
              value={effect.featherSoftness}
              onChange={(e) => patch({ featherSoftness: Number(e.target.value) })}
            />
          </Field>
          <Field
            label={l('边缘透明度', 'Edge opacity', '縁の不透明度')}
            value={`${effect.edgeOpacity}%`}
          >
            <input
              type="range"
              min="0"
              max="100"
              value={effect.edgeOpacity}
              onChange={(e) => patch({ edgeOpacity: Number(e.target.value) })}
            />
          </Field>
          <label className="toggle-row">
            <span>{l('反转（淡化中心）', 'Reverse (fade center)', '反転（中央を透過）')}</span>
            <input
              type="checkbox"
              checked={effect.reverse}
              onChange={(e) => patch({ reverse: e.target.checked })}
            />
          </label>
        </div>
      )}

      {activeMode === 'local' && (
        <div className="bg-studio-panel">
          <Field label={l('区域形状', 'Region shape', '範囲の形状')}>
            <div className="segmented">
              {(
                [
                  ['rect', l('矩形', 'Rectangle', '矩形')],
                  ['ellipse', l('椭圆', 'Ellipse', '楕円')],
                ] as const
              ).map(([shape, label]) => (
                <button
                  key={shape}
                  type="button"
                  className={effect.localShape === shape ? 'active' : ''}
                  onClick={() => patch({ localShape: shape as BgLocalShape })}
                >
                  {label}
                </button>
              ))}
            </div>
          </Field>
          <Field label={l('位置 X', 'Position X', '位置 X')} value={`${effect.localX}%`}>
            <input
              type="range"
              min="0"
              max="100"
              value={effect.localX}
              onChange={(e) => patch({ localX: Number(e.target.value) })}
            />
          </Field>
          <Field label={l('位置 Y', 'Position Y', '位置 Y')} value={`${effect.localY}%`}>
            <input
              type="range"
              min="0"
              max="100"
              value={effect.localY}
              onChange={(e) => patch({ localY: Number(e.target.value) })}
            />
          </Field>
          <Field label={l('宽度', 'Width', '幅')} value={`${effect.localW}%`}>
            <input
              type="range"
              min="10"
              max="100"
              value={effect.localW}
              onChange={(e) => patch({ localW: Number(e.target.value) })}
            />
          </Field>
          <Field label={l('高度', 'Height', '高さ')} value={`${effect.localH}%`}>
            <input
              type="range"
              min="10"
              max="100"
              value={effect.localH}
              onChange={(e) => patch({ localH: Number(e.target.value) })}
            />
          </Field>
          <Field
            label={l('选区羽化', 'Edge feather', '境界ぼかし')}
            value={`${effect.localFeather}%`}
          >
            <input
              type="range"
              min="0"
              max="35"
              value={effect.localFeather}
              onChange={(e) => patch({ localFeather: Number(e.target.value) })}
            />
          </Field>
          <Field
            label={l('选区不透明度', 'Region opacity', '範囲の不透明度')}
            value={`${effect.localOpacity}%`}
          >
            <input
              type="range"
              min="0"
              max="100"
              value={effect.localOpacity}
              onChange={(e) => patch({ localOpacity: Number(e.target.value) })}
            />
          </Field>
          <label className="toggle-row">
            <span>{l('反转选区（作用于外部）', 'Invert (affect outside)', '反転（外側を透過）')}</span>
            <input
              type="checkbox"
              checked={effect.localInvert}
              onChange={(e) => patch({ localInvert: e.target.checked })}
            />
          </label>
        </div>
      )}

      <div className="bg-studio-framing">
        <Field label={l('缩放', 'Zoom', '拡大')} value={`${effect.zoom}%`}>
          <input
            type="range"
            min="100"
            max="220"
            value={effect.zoom}
            onChange={(e) => patch({ zoom: Number(e.target.value) })}
          />
        </Field>
        <div className="bg-two-col">
          <Field label={l('焦点 X', 'Focus X', '焦点 X')} value={`${effect.posX}%`}>
            <input
              type="range"
              min="0"
              max="100"
              value={effect.posX}
              onChange={(e) => patch({ posX: Number(e.target.value) })}
            />
          </Field>
          <Field label={l('焦点 Y', 'Focus Y', '焦点 Y')} value={`${effect.posY}%`}>
            <input
              type="range"
              min="0"
              max="100"
              value={effect.posY}
              onChange={(e) => patch({ posY: Number(e.target.value) })}
            />
          </Field>
        </div>
      </div>
    </div>
  )
}
