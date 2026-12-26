export function missingPage(path: string) {
  if (/^\/ja(?:\/|$)/.test(path)) {
    return { title:'ページが見つかりません', action:'エディターに戻る', home:'/ja/' }
  }
  if (/^\/en(?:\/|$)/.test(path)) {
    return { title:'Page not found', action:'Back to the editor', home:'/en/' }
  }
  return { title:'这个页面不存在', action:'返回编辑器', home:'/' }
}
