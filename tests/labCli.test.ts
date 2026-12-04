import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { networkInterfaces } from 'node:os'
import { createInterface } from 'node:readline'
import { expect, test } from 'vitest'

test('the lab starts when --host has no address', async () => {
  const child = spawn(process.execPath, ['scripts/site.mjs', 'dev', '--host', '--port', '0', '--docs-port', '0'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 10_000,
  })
  const closed = once(child, 'close')
  let errors = ''
  child.stderr.setEncoding('utf8').on('data', chunk => (errors += chunk))
  const lines = createInterface({ input: child.stdout })
  try {
    for await (const line of lines) {
      if (!line.startsWith('Planetory: ')) continue
      const url = new URL(line.slice('Planetory: '.length))
      const network = Object.values(networkInterfaces())
        .flatMap(addresses => addresses ?? [])
        .find(address => address.family === 'IPv4' && !address.internal)
      url.hostname = network?.address ?? '127.0.0.1'
      const response = await fetch(url, { signal: AbortSignal.timeout(3000) })
      expect(response.status).toBe(200)
      await response.text()
      return
    }
    await closed
    throw new Error(errors || 'The lab exited before printing its URL')
  } finally {
    lines.close()
    child.kill()
    await closed
  }
}, 15_000)
