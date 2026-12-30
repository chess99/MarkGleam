import { useEffect, useState } from 'react'
import { analyticsAllowed, privacySignal, setAnalyticsAllowed } from '../lib/analytics'
import { language, request } from '../lib/account'
import { localize } from '../lib/copy'
import type { Locale } from '../types'

type Choices = { measure: boolean; referral: boolean; explicit: boolean }
const readChoices = (signal?: AbortSignal) =>
  request<Choices>('acquisition/preferences', undefined, { signal })

export function PrivacyPreferences({ locale }: { locale: Locale }) {
  const l = localize(locale)
  const [choices, setChoices] = useState<Choices>()
  const [optional, setOptional] = useState(analyticsAllowed)
  const [status, setStatus] = useState<
    'loading' | 'failed' | 'ready' | 'saving' | 'saved' | 'error'
  >('loading')
  const [attempt, setAttempt] = useState(0)
  const gpc = privacySignal()

  useEffect(() => {
    const controller = new AbortController()
    readChoices(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        setChoices(result)
        setStatus('ready')
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus('failed')
      })
    return () => controller.abort()
  }, [attempt])

  const save = async () => {
    if (!choices || status === 'saving') return
    setStatus('saving')
    try {
      // 先撤回可选服务，避免网络异常时继续按原选择发送事件。
      if (!optional) setAnalyticsAllowed(false)
      const response = await fetch('/api/acquisition/preferences', {
        method: 'POST',
        body: new URLSearchParams({
          lang: language(locale),
          measure: choices.measure && !gpc ? '1' : '0',
          referral: choices.referral ? '1' : '0',
        }),
        redirect: 'manual',
        credentials: 'same-origin',
        signal: AbortSignal.timeout(20000),
      })
      if (response.type !== 'opaqueredirect' && !response.ok) throw new Error()
      const saved = await readChoices()
      if (!saved.explicit || saved.measure !== (choices.measure && !gpc) || saved.referral !== choices.referral)
        throw new Error()
      if (optional) setAnalyticsAllowed(true)
      setStatus('saved')
    } catch {
      setStatus('error')
    }
  }

  return (
    <section className="privacy-preferences" aria-labelledby="privacy-heading">
      <h2 id="privacy-heading">
        {l('此浏览器的隐私设置', 'Privacy in this browser', 'このブラウザのプライバシー設定')}
      </h2>
      {status === 'loading' ? (
        <p role="status">{l('正在读取设置…', 'Loading settings…', '設定を読み込み中…')}</p>
      ) : status === 'failed' ? (
        <button
          className="asset-button"
          type="button"
          onClick={() => {
            setStatus('loading')
            setAttempt((value) => value + 1)
          }}
        >
          {l('读取失败，重试', 'Unable to load settings. Retry', '読み込み失敗。再試行')}
        </button>
      ) : (
        choices && (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void save()
            }}
          >
            <label>
              <input
                type="checkbox"
                disabled={gpc || status === 'saving'}
                checked={!gpc && choices.measure}
                onChange={(event) => {
                  setChoices({ ...choices, measure: event.target.checked })
                  setStatus('ready')
                }}
              />
              {l(
                '允许本站统计访问来源',
                'Allow site visits and traffic sources to be counted',
                'サイト内でのアクセス元の集計を許可する',
              )}
            </label>
            <label>
              <input
                type="checkbox"
                disabled={status === 'saving'}
                checked={choices.referral}
                onChange={(event) => {
                  setChoices({ ...choices, referral: event.target.checked })
                  setStatus('ready')
                }}
              />
              {l(
                '记住邀请来源，用于发放邀请奖励',
                'Remember referrals for invitation rewards',
                '紹介特典のために紹介元を記録する',
              )}
            </label>
            <label>
              <input
                type="checkbox"
                disabled={gpc || status === 'saving'}
                checked={!gpc && optional}
                onChange={(event) => {
                  setOptional(event.target.checked)
                  setStatus('ready')
                }}
              />
              {l(
                '允许 Google Analytics 和百度统计',
                'Allow Google Analytics and Baidu Analytics',
                'Google Analytics と百度統計を許可する',
              )}
            </label>
            {gpc && (
              <small>
                {l(
                  '浏览器已发出隐私保护信号，访问统计已关闭。',
                  'Your browser’s privacy signal has disabled analytics.',
                  'ブラウザのプライバシー設定に従いアクセス解析を無効にしています。',
                )}
              </small>
            )}
            <button className="asset-button" disabled={status === 'saving'}>
              {status === 'saving'
                ? l('正在保存…', 'Saving…', '保存中…')
                : l('保存选择', 'Save choices', '設定を保存')}
            </button>
            {status === 'saved' && (
              <small role="status">{l('已保存', 'Saved', '保存しました')}</small>
            )}
            {status === 'error' && (
              <small role="alert">
                {l(
                  '保存失败，请检查网络和浏览器存储权限后重试。',
                  'Could not save. Check your connection and browser storage settings, then retry.',
                  '通信とブラウザの保存設定を確認してから再度お試しください。',
                )}
              </small>
            )}
          </form>
        )
      )}
    </section>
  )
}
