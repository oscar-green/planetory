import { syncSnippets } from './snippets.mjs'
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { publicApi, renderReference } from './reference.mjs'
import { COLOR_FIELDS, NUMBER_FIELDS, WORLD_KINDS } from '../dist/index.js'

export function markdownFiles(directory = 'docs') {
  return readdirSync(directory, { withFileTypes: true }).flatMap(item =>
    item.isDirectory() ? markdownFiles(`${directory}/${item.name}`) : item.name.endsWith('.md') ? [`${directory}/${item.name}`] : [],
  )
}
const table = (head, rows) => [head, head.map(() => '---'), ...rows].map(row => `| ${row.join(' | ')} |`).join('\n')
const names = fields => fields.map(field => `\`${field.key}\``).join(', ')
// Tables between `<!-- table: name -->` and `<!-- /table -->` come from the package's own data.
const tables = {
  kinds: () =>
    table(
      ['Kind', 'Body', 'Styles', 'Description'],
      WORLD_KINDS.map(kind => [`\`${kind.id}\``, kind.body, kind.styles.map(style => `\`${style.id}\``).join(', '), kind.description]),
    ),
  numbers: () =>
    table(
      ['Field', 'Body', 'Range', 'Live', 'Meaning'],
      NUMBER_FIELDS.map(field => [
        `\`${field.key}\``,
        field.applies,
        `${field.min} to ${field.max}${field.unit === '°' ? '°' : ''}${field.integer ? ', whole' : ''}`,
        field.live ? 'yes' : '',
        field.help,
      ]),
    ),
  colors: () =>
    table(
      ['Body', 'Live', 'Rebuild'],
      [...new Set(COLOR_FIELDS.map(field => field.applies))].map(body => {
        const fields = COLOR_FIELDS.filter(field => field.applies === body)
        return [body, names(fields.filter(field => field.live)), names(fields.filter(field => !field.live))]
      }),
    ),
}
/** Refresh every generated part of a guide page: example snippets and data tables. */
export function syncDocs(text) {
  return syncSnippets(text).replace(
    /(<!-- table: (\w+) -->\n)[\s\S]*?(<!-- \/table -->)/g,
    (_, start, name, end) => `${start}${tables[name]()}\n${end}`,
  )
}
if (process.argv[1]?.endsWith('/docs.mjs')) {
  for (const [entry, exports] of Object.entries(publicApi())) writeFileSync(`docs/api-${entry}.md`, renderReference(entry, exports))
  for (const file of [...markdownFiles(), 'README.md']) writeFileSync(file, syncDocs(readFileSync(file, 'utf8')))
}
