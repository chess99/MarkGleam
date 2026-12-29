export function missingPage(path: string) {
  if (/^\/ja(?:\/|$)/.test(path)) {
    return { title:'ページが見つかりません', action:'エディターに戻る', home:'/ja/' }
  }
  // 编辑器用 /en/ 标记英文，账户与后台的英文地址没有语言前缀。
  if (/^\/(?:en|settings|admin|api-explorer)(?:\/|$)/.test(path)) {
    return { title:'Page not found', action:'Back to the editor', home:'/en/' }
  }
  return { title:'这个页面不存在', action:'返回编辑器', home:'/' }
}
