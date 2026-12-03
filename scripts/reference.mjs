import ts from 'typescript'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'

export const entries = { planetory: 'dist/index.d.ts', generator: 'dist/generator/index.d.ts', parts: 'dist/parts.d.ts' }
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
              source: node
                .getSourceFile()
                .fileName.replace(/^dist\//, 'src/')
                .replace(/\.d\.ts$/, '.ts'),
            }
          })
          .sort((a, b) => a.name.localeCompare(b.name)),
      ]
    }),
  )
}
const examples = {
  'planetory:createPlanetSystem': 'examples/smallest/main.js',
  'planetory:newWorld': 'examples/customize/worlds.js',
  'planetory:createBlueprint': 'examples/blueprint/worker.js',
  'planetory:configurePlanetory': 'examples/workers/main.js',
  'planetory:worldFromJson': 'examples/saving/main.js',
  'generator:createPlanetBody': 'examples/node/generate.mjs',
  'parts:installPlanetSurfaceWorker': 'examples/workers/surface.js',
  'parts:buildLandMaps': 'examples/workers/tuning.js',
}
function example(entry, name) {
  const path = examples[`${entry}:${name}`]
  if (!path) return ''
  return `\nExample from [${path}](../${path}):\n\n<!-- example: ${path} -->\n\`\`\`js\n${readFileSync(path, 'utf8').trimEnd()}\n\`\`\`\n`
}
export function renderReference(entry, exports, descriptions) {
  const intro =
    entry === 'parts'
      ? 'Advanced entry. You own scene ordering, readiness, clocks and disposal. Start with the high-level system unless you need these pieces.'
      : entry === 'generator'
        ? 'CPU generation. No DOM or three.js is required. Definitions and sampled fields use generator units, not renderer scene units.'
        : 'World authoring, validation, blueprints and the ready-to-draw system.'
  return (
    `# ${entry === 'planetory' ? 'planetory' : `planetory/${entry}`} API\n\n${intro}\n\nThese signatures are generated from the built declarations. Long GLSL string literals are shown as string. Named types in signatures are described on this page or in the other entry references. Internal implementation types remain available through inference; do not import private paths.\n\nSee [first planet](getting-started.md), [editing](editing.md), [Node generation](generator.md), [blueprints](blueprint.md) and [worker factories](workers.md) for executable examples.\n\n` +
    exports
      .map(
        e =>
          `## ${e.name}\n\n${descriptions[`${entry}:${e.name}`] ?? e.description}\n\n\`\`\`ts\n${e.signature}\n\`\`\`\n${example(entry, e.name)}`,
      )
      .join('\n')
  )
}
if (process.argv[1]?.endsWith('/reference.mjs')) {
  const api = publicApi()
  const descriptions = existsSync('scripts/api-descriptions.json') ? JSON.parse(readFileSync('scripts/api-descriptions.json', 'utf8')) : {}
  const missing = Object.entries(api).flatMap(([entry, exports]) =>
    exports.filter(e => !e.description && !descriptions[`${entry}:${e.name}`]).map(e => `${entry}:${e.name}`),
  )
  if (missing.length) console.log(JSON.stringify(missing, null, 2))
  else
    for (const [entry, exports] of Object.entries(api)) writeFileSync(`docs/api-${entry}.md`, renderReference(entry, exports, descriptions))
}
