export function productHelp(t: (zh: string, en: string) => string) {
  return [{
    enabled: true,
    name: t('创作和导出', 'Creating and exporting'),
    path: '/',
    questions: [
      [t('是否需要登录？', 'Do I need an account?'),
        t('免费导出不限次数。登录后可在不同设备使用已购买的 PRO 权益。',
          'Free exports are unlimited. Sign in to use your PRO purchase on other devices.')],
      [t('如何转移预设？', 'How do I transfer presets?'),
        t('在主题的“我的预设”里导出 JSON，再在另一台设备导入。预设可能包含头像或背景，分享前请检查。',
          'Export JSON in My presets under Themes and import it on the other device. Check for personal images before sharing.')],
    ],
  }]
}
