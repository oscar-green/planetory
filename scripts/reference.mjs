import { exampleText } from './snippets.mjs'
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
const commonTasks = {
  planetory: [
    ['Create a system', 'Give the system your renderer; wait for ready before drawing.', 'examples/smallest/main.js#L9-L12'],
    ['Describe a world', 'Choose a kind and seed, then add validated overrides.', 'examples/customize/worlds.js#L3-L12'],
    [
      'Change it',
      'The system checks every construction field and its colour program. The example host keeps the old picture until replacement is ready.',
      'examples/editing/changes.js#L4-L10',
    ],
    ['Save it', 'Serialize the recipe as JSON; load with worldFromJson.', 'examples/saving/main.js#L11-L15'],
    ['Dispose', 'Stop drawing, dispose the system, then release your renderer.', 'examples/smallest/main.js#L30-L32'],
  ],
  generator: [
    [
      'Create a generation workflow',
      'This entry creates CPU data, not a render system. Import the functions used below:',
      'examples/node/lifecycle.mjs#L1-L1',
    ],
    [
      'Describe a world',
      'Generator definitions use families and canonical units. They are distinct from the user-facing WorldDescription.',
      'examples/node/lifecycle.mjs#L4-L4',
    ],
    ['Change it', 'Create another immutable definition and generate its field.', 'examples/node/lifecycle.mjs#L5-L6'],
    ['Save it', 'The versioned definition round-trips through JSON.', 'examples/node/lifecycle.mjs#L7-L8'],
    [
      'Dispose',
      'There is no GPU allocation or dispose method. Release your references to definitions and fields when finished. Returning just the results keeps ownership explicit:',
      'examples/node/lifecycle.mjs#L9-L9',
    ],
  ],
  parts: [
    [
      'Create a surface',
      'Advanced: you own the scene, camera, clock, preparation and disposal. This example omits companions and sky. body and style come from resolveWorld below.',
      'examples/parts/main.js#L14-L19',
    ],
    [
      'Describe a world',
      'Use the main entry to resolve a user-facing recipe into canonical body and drawing style.',
      'examples/parts/main.js#L12-L13',
    ],
    [
      'Change it',
      'Update lighting and time before each draw. For a different body, prepare a replacement surface and dispose the old one; use the main system and canApplyLive for full world edits.',
      'examples/parts/main.js#L29-L32',
    ],
    ['Save it', 'Save the world recipe through the main entry, never textures or mesh state.', 'examples/parts/main.js#L33-L34'],
    ['Dispose', 'Cancel unfinished generation, remove the mesh and release the owned surface resources.', 'examples/parts/main.js#L40-L45'],
  ],
}
function mostUsed(entry) {
  return (
    '## Most used\n\n' +
    commonTasks[entry]
      .map(
        ([title, description, reference]) =>
          `### ${title}\n\n${description}\n\n<!-- example: ${reference} -->\n\`\`\`js\n${exampleText(reference)}\n\`\`\`\n\n[Full example](../${reference.split('#')[0]}).\n`,
      )
      .join('\n') +
    (entry === 'parts' ? '\n[Run the surface example](../examples/parts/index.html?mute=1).\n' : '')
  )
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
    mostUsed(entry) +
    '\n## All exports, alphabetically\n\n<!-- public-exports -->\n\n' +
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
