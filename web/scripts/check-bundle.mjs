// Brief section 15: initial JS under 170 KB gzipped. Counts the entry script and every chunk it preloads.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const LIMIT_KB = 170
const dist = new URL('../dist/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const html = readFileSync(join(dist, 'index.html'), 'utf8')
const files = new Set()
for (const match of html.matchAll(/<script[^>]+src="\/([^"]+\.js)"/g)) files.add(match[1])
for (const match of html.matchAll(/<link[^>]+rel="modulepreload"[^>]+href="\/([^"]+\.js)"/g))
  files.add(match[1])
let total = 0
for (const file of files) {
  const size = gzipSync(readFileSync(join(dist, file)), { level: 9 }).length
  total += size
  console.log(`${(size / 1024).toFixed(1).padStart(7)} KB  ${file}`)
}
const kb = total / 1024
console.log(`${kb.toFixed(1).padStart(7)} KB  initial JS, gzipped (limit ${LIMIT_KB} KB)`)
if (files.size === 0 || kb > LIMIT_KB) {
  console.error(files.size === 0 ? 'No entry script found in dist/index.html.' : 'Initial JS is over budget.')
  process.exit(1)
}
