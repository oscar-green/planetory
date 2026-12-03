import { readFileSync } from 'node:fs'

export function exampleText(reference) {
  const [path, range] = reference.split('#')
  const text = readFileSync(path, 'utf8').trimEnd()
  if (!range) return text
  const match = /^L(\d+)-L(\d+)$/.exec(range)
  if (!match) throw new Error(`Invalid example range: ${reference}`)
  const lines = text.split('\n'),
    first = Number(match[1]),
    last = Number(match[2])
  if (first < 1 || last < first || last > lines.length) throw new Error(`Example range outside file: ${reference}`)
  const selected = lines.slice(first - 1, last)
  const indent = Math.min(...selected.filter(line => line.trim()).map(line => line.length - line.trimStart().length))
  return selected.map(line => line.slice(indent)).join('\n')
}
export function syncSnippets(text) {
  return text.replace(
    /(<!-- example: ([^ ]+) -->\n```[^\n]*\n)[\s\S]*?^(```)/gm,
    (_, start, path, end) => start + exampleText(path) + '\n' + end,
  )
}
