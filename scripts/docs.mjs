import { syncSnippets } from './snippets.mjs'
export { syncSnippets } from './snippets.mjs'
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { publicApi, renderReference } from './reference.mjs'
export function markdownFiles(directory = 'docs') {
  return readdirSync(directory, { withFileTypes: true }).flatMap(item =>
    item.isDirectory() ? markdownFiles(`${directory}/${item.name}`) : item.name.endsWith('.md') ? [`${directory}/${item.name}`] : [],
  )
}
if (process.argv[1]?.endsWith('/docs.mjs')) {
  const descriptions = JSON.parse(readFileSync('scripts/api-descriptions.json', 'utf8'))
  for (const [entry, exports] of Object.entries(publicApi()))
    writeFileSync(`docs/api-${entry}.md`, renderReference(entry, exports, descriptions))
  for (const file of [...markdownFiles(), 'README.md']) writeFileSync(file, syncSnippets(readFileSync(file, 'utf8')))
}
