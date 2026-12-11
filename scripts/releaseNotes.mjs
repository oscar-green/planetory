// Prints the changelog's section for one version: the notes of its GitHub release.
//   node scripts/releaseNotes.mjs [version]
// Fails when the version is not the package's own or has no section, so a tag cannot be released without notes.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/** The text under `## version` in CHANGELOG.md, up to the next version; empty when there is none. */
export function releaseNotes(version) {
  const sections = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8').split(/^## /m)
  const section = sections.find(text => text.split('\n', 1)[0].trim() === version)
  return section ? section.slice(section.indexOf('\n')).trim() : ''
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const wanted = process.argv[2] ?? version
  const notes = releaseNotes(wanted)
  if (wanted !== version) throw new Error(`${wanted} is not the package version, ${version}`)
  if (!notes) throw new Error(`CHANGELOG.md has no section for ${wanted}`)
  console.log(notes)
}
