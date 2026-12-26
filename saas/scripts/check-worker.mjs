import { resolve, relative, sep } from 'node:path'
import ts from 'typescript'

// 第三方声明可能间接加载 @types/node。依赖实际解析结果判断全局名称，允许同名局部变量与对象属性。
const hostNames = new Set(['process','Buffer','global','__dirname','__filename','require','module','exports','setImmediate','clearImmediate'])
export function workerDiagnostics(root = process.cwd(), configName = 'tsconfig.worker.json') {
  const config = resolve(root, configName)
  const { config: raw, error } = ts.readConfigFile(config, ts.sys.readFile)
  if (error) return [error]
  const {options, fileNames, errors} = ts.parseJsonConfigFileContent(raw, ts.sys, root, {noEmit:true}, config)
  if (errors.length) return errors
  const program = ts.createProgram(fileNames, options)
  const diagnostics = ts.getPreEmitDiagnostics(program).slice()
  const checker = program.getTypeChecker()
  for (const file of program.getSourceFiles()) {
    if (file.isDeclarationFile || !relative(root,file.fileName).startsWith('src' + sep)) continue
    function visit(node) {
      if (ts.isIdentifier(node) && hostNames.has(node.text)) {
        const parent = node.parent
        const symbol = ts.isShorthandPropertyAssignment(parent)
          ? checker.getShorthandAssignmentValueSymbol(parent)
          : checker.getSymbolAtLocation(node)
        if (symbol?.declarations?.some(d => d.getSourceFile().isDeclarationFile &&
            /[\\/]@types[\\/]node[\\/]/.test(d.getSourceFile().fileName))) {
          diagnostics.push({
            file, start:node.getStart(file), length:node.getWidth(file),
            category:ts.DiagnosticCategory.Error, code:95001,
            messageText:'Worker 运行时不允许隐式使用 Node 全局变量 ' + node.text,
          })
        }
      }
      ts.forEachChild(node,visit)
    }
    visit(file)
  }
  return diagnostics
}

if (import.meta.main) {
  const errors = workerDiagnostics()
  if (errors.length) {
    console.error(ts.formatDiagnostics(errors, { getCurrentDirectory:ts.sys.getCurrentDirectory,
      getCanonicalFileName:path => path, getNewLine:() => ts.sys.newLine }))
    process.exitCode = 1
  } else console.log('Worker 类型与运行时全局变量检查通过')
}
