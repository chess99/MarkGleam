// 静态检查面向用户的错误文字。业务事件由 contracts/messages.ts 的类型契约约束。
import { readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import ts from 'typescript'

const dictionary = 'src/platform/server-messages.ts'
const han = /\p{Script=Han}/u
const position = (source, node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1

function sources(root) {
  const files = []
  function visit(folder) {
    for (const entry of readdirSync(folder, { withFileTypes:true })) {
      const file = join(folder,entry.name)
      if (entry.isDirectory()) visit(file)
      if (entry.isFile() && /\.[cm]?[jt]s$/.test(entry.name) && !/\.(test|spec|gen|d)\.[cm]?[jt]s$/.test(entry.name))
        files.push(file)
    }
  }
  for (const dir of readdirSync(join(root,'src'), {withFileTypes:true})) {
    if (dir.isDirectory() && ['platform','providers','modules','domain','integrations'].includes(dir.name))
      visit(join(root,'src',dir.name))
  }
  return files
}

function dictionaryKeys(source, errors) {
  const keys = new Set()
  const names = new Set(['english','chinese'])
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      const { name, initializer } = declaration
      if (!ts.isIdentifier(name) || !names.delete(name.text)) continue
      if (!initializer || !ts.isObjectLiteralExpression(initializer)) {
        errors.push(`${dictionary}:${position(source,name)} 词典必须使用静态对象`)
        continue
      }
      for (const field of initializer.properties) {
        const location = `${dictionary}:${position(source,field)}`
        if (!ts.isPropertyAssignment(field) || !ts.isStringLiteralLike(field.name) ||
            !ts.isStringLiteralLike(field.initializer)) {
          errors.push(location + ' 译文和原文须为字符串字面量')
          continue
        }
        const text = field.name.text, translation = field.initializer.text
        if (keys.has(text)) errors.push(location + ' 重复的静态文案')
        if (!text.trim() || !translation.trim() || han.test(text) !== (name.text === 'english') ||
            han.test(text) === han.test(translation)) errors.push(location + ' 检查静态文案及译文的语言')
        keys.add(text)
      }
    }
  }
  for (const name of names) errors.push(dictionary + ':1 缺少静态词典 ' + name)
  return keys
}

// 只展开编译时可确定的分支与常量。跟随当前词法作用域，避免拿到同名的其他变量。
function literals(expr, checker, seen = new Set()) {
  if (!expr || seen.has(expr)) return []
  seen.add(expr)
  const read = node => literals(node, checker, seen)
  if (ts.isStringLiteralLike(expr)) return [expr.text]
  if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isNonNullExpression(expr) ||
      ts.isSatisfiesExpression(expr) || ts.isAwaitExpression(expr)) return read(expr.expression)
  if (ts.isConditionalExpression(expr)) return [...read(expr.whenTrue), ...read(expr.whenFalse)]
  if (ts.isBinaryExpression(expr)) {
    const op = expr.operatorToken.kind
    if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken)
      return [...read(expr.left), ...read(expr.right)]
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return read(expr.right)
    if (op === ts.SyntaxKind.PlusToken) {
      const left = read(expr.left), right = read(expr.right)
      if (left.length === 1 && right.length === 1) return [left[0] + right[0]]
    }
  }
  if (ts.isIdentifier(expr)) {
    const decl = checker.getSymbolAtLocation(expr)?.valueDeclaration
    if (decl && ts.isVariableDeclaration(decl) && decl.parent.flags & ts.NodeFlags.Const)
      return read(decl.initializer)
    if (decl && ts.isParameter(decl)) return read(decl.initializer)
  }
  if (ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression) &&
      expr.expression.name.text === 'catch' && expr.arguments[0] && ts.isArrowFunction(expr.arguments[0]))
    return read(expr.arguments[0].body)
  return []
}

// check 同时也是 Drizzle 的约束构建器，ensure 也用于本机备份。只识别 HTTP 和领域校验入口。
function callee(expr, checker) {
  if (!ts.isIdentifier(expr)) return
  const decl = checker.getSymbolAtLocation(expr)?.declarations?.[0]
  const imported = decl && ts.isImportSpecifier(decl)
  const name = imported ? decl.propertyName?.text ?? decl.name.text : expr.text
  const path = imported ? decl.parent.parent.parent.moduleSpecifier.text : expr.getSourceFile().fileName
  if (decl && name === 'check' && !/(?:^|\/)model(?:\.ts)?$/.test(path)) return
  if (decl && name === 'ensure' && !/(?:^|\/)http(?:\.ts)?$/.test(path)) return
  return name
}

function messageArgument(node, checker, file) {
  if (ts.isNewExpression(node)) {
    const name = callee(node.expression,checker)
    if (name === 'HttpError') return node.arguments?.[1]
    if (name === 'InviteDenied') return node.arguments?.[0]
  }
  if (ts.isCallExpression(node)) {
    if (node.expression.kind === ts.SyntaxKind.SuperKeyword) {
      const cls = ts.findAncestor(node, ts.isClassDeclaration)
      if (cls?.heritageClauses?.some(c => c.types.some(t => callee(t.expression, checker) === 'HttpError')))
        return node.arguments[1]
    }
    const name = callee(node.expression,checker)
    if (file === 'src/modules/agents/platform/mcp-server.mjs' && ['failure','displayError'].includes(name))
      return node.arguments[0]
    if (['check','ensure','invitationCheck'].includes(name)) return node.arguments[1]
    if (['errorText','systemText'].includes(name)) return node.arguments[0]
  }
  if (ts.isPropertyAssignment(node) && ['error','lastError'].includes(node.name.text)) return node.initializer
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) && ['error','lastError'].includes(node.left.name.text)) return node.right
  if (ts.isReturnStatement(node) && file === 'src/platform/outbox.ts') {
    // send 返回的失败原因会持久化并出现在管理后台。其他返回值可能是协议常量或用户内容。
    const owner = ts.findAncestor(node, ts.isFunctionLike)
    if (owner?.name?.text === 'send') return node.expression
  }
}

export function checkMessages(root = process.cwd()) {
  const files = sources(root)
  // 不执行项目代码，也不加载依赖包和声明文件。类型检查器仅用于识别别名和常量的声明。
  const program = ts.createProgram(files, { allowJs:true, noResolve:true, noLib:true, types:[], noEmit:true })
  const checker = program.getTypeChecker()
  const errors = []
  const catalog = program.getSourceFile(join(root,dictionary))
  if (!catalog) return { errors:[dictionary + ':1 缺少服务端词典'], checked:0 }
  const keys = dictionaryKeys(catalog, errors)
  const checked = new Set()
  for (const source of program.getSourceFiles()) {
    if (source === catalog) continue
    const file = relative(root,source.fileName).split(sep).join('/')
    // 备份工具的诊断只写入本机 CLI，未通过 HTTP 词典渲染。
    if (file === 'src/platform/backup.ts' || file === 'src/platform/backup-stream.ts') continue
    function inspect(node) {
      const argument = messageArgument(node, checker, file)
      if (argument) for (const value of new Set(literals(argument,checker))) {
        if (!value.trim()) continue
        checked.add(value)
        if (!keys.has(value)) {
          const language = han.test(value) ? '英文' : '中文'
          errors.push(`${file}:${position(source,argument)} 缺少${language}译文，请更新 ${dictionary}`)
        }
      }
      ts.forEachChild(node,inspect)
    }
    inspect(source)
  }
  return { errors, checked:checked.size }
}

if (import.meta.main) {
  const { errors, checked } = checkMessages()
  if (errors.length) {
    console.error(errors.join('\n'))
    process.exitCode = 1
  } else console.log(checked + ' 条静态服务端文案均有双语译文')
}
