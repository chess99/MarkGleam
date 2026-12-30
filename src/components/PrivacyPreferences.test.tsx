import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { analyticsAllowed, setAnalyticsAllowed } from '../lib/analytics'
import { PrivacyPreferences } from './PrivacyPreferences'

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('keeps third-party analytics separate from site measurement and verifies saved choices', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ measure: true, referral: true, explicit: true }))
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json({ measure: true, referral: false, explicit: true }))
  vi.stubGlobal('fetch', fetch)
  render(<PrivacyPreferences locale="ja" />)
  const external = await screen.findByLabelText(/Google Analytics/)
  await waitFor(() => expect(external).toBeEnabled())
  expect(external).not.toBeChecked()
  fireEvent.click(screen.getByLabelText(/紹介特典/))
  fireEvent.click(external)
  expect(analyticsAllowed()).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: '設定を保存' }))
  expect(await screen.findByRole('status')).toHaveTextContent('保存しました')
  expect(fetch.mock.calls[1][1].body.toString()).toBe('lang=ja&measure=1&referral=0')
  expect(analyticsAllowed()).toBe(true)
})

it('respects expiry, withdrawal and the browser privacy signal', () => {
  vi.useFakeTimers()
  setAnalyticsAllowed(true)
  expect(analyticsAllowed()).toBe(true)
  vi.advanceTimersByTime(180 * 24 * 60 * 60 * 1000)
  expect(analyticsAllowed()).toBe(false)
  setAnalyticsAllowed(true)
  setAnalyticsAllowed(false)
  expect(analyticsAllowed()).toBe(false)
  setAnalyticsAllowed(true)
  vi.stubGlobal('navigator', { globalPrivacyControl: true })
  expect(analyticsAllowed()).toBe(false)
})
