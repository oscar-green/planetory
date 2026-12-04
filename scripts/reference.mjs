import ts from 'typescript'
import { relative } from 'node:path'

export const entries = { planetory: 'dist/index.d.ts', generator: 'dist/generator/index.d.ts', worker: 'dist/worker.d.ts' }
export function publicApi() {
  const program = ts.createProgram(Object.values(entries), {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    skipLibCheck: true,
  })
  const checker = program.getTypeChecker()
  const printer = ts.createPrinter({ removeComments: true })
  return Object.fromEntries(
    Object.entries(entries).map(([entry, path]) => {
      const source = program.getSourceFile(path)
      const exports = checker.getExportsOfModule(checker.getSymbolAtLocation(source))
      return [
        entry,
        exports
          .map(ex => {
            const symbol = ex.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(ex) : ex
            const node = symbol.declarations[0]
            let signature
            if (ts.isVariableDeclaration(node))
              signature =
                node.initializer && ts.isStringLiteral(node.initializer) && node.initializer.text.length > 120
                  ? `const ${ex.name}: string`
                  : `const ${printer.printNode(ts.EmitHint.Unspecified, node, node.getSourceFile())}`
            else
              signature = printer
                .printNode(ts.EmitHint.Unspecified, node, node.getSourceFile())
                .replace(/^export /, '')
                .replace(/^declare /, '')
            return {
              name: ex.name,
              signature,
              description: ts.displayPartsToString(symbol.getDocumentationComment(checker)),
              source: relative(process.cwd(), node.getSourceFile().fileName)
                .replace(/^dist\//, 'src/')
                .replace(/\.d\.ts$/, '.ts'),
            }
          })
          .sort((a, b) => a.name.localeCompare(b.name)),
      ]
    }),
  )
}
const intros = {
  planetory: 'Describe a world, draw it, save it, and read its data. Start with the [guide](index.md).',
  generator: 'CPU generation with no DOM and no three.js. Runs in Node and in workers. See [Generate in Node](generator.md).',
  worker: 'For bundlers that cannot emit the worker themselves. See [Bundlers and workers](workers.md).',
}
// Literal tables print as hundreds of lines of type; link to the source instead.
function signature(e) {
  const lines = e.signature.split('\n')
  if (!e.signature.startsWith('const ') || lines.length <= 24) return `\`\`\`ts\n${e.signature}\n\`\`\`\n`
  return `\`\`\`ts\nconst ${e.name} // literal table\n\`\`\`\n\nValues: [${e.source}](../${e.source}).\n`
}
export function renderReference(entry, exports) {
  return (
    `# ${entry === 'planetory' ? 'planetory' : `planetory/${entry}`} API\n\n${intros[entry]}\n\n` +
    'Generated from the type declarations. Every export is listed alphabetically.\n\n<!-- public-exports -->\n\n' +
    exports.map(e => `## ${e.name}\n\n${e.description.replace(/\s*\n\s*/g, ' ')}\n\n${signature(e)}`).join('\n')
  )
}
