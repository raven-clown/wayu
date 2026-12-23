// Turns the lines of run.sh into a table with the middle run of each.
//   cd benchmarks/.work && bash run.sh node wayu fastify | node ../table.mjs
import { readFileSync, realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const CASES = ['text', 'get', 'post']

/**
 * A line is `<runtime> <case> <name> <requests per second>`.
 * After a bad reply the last word is `ERR`, and the number is alone on the next line.
 */
export function table(text) {
  const lines = text.split('\n').map((line) => line.trim().split(/\s+/))
  const runs = lines.filter((words) => CASES.includes(words[1]))
  const names = [...new Set(runs.map((words) => words[2]))]
  const rows = names.map((name) => {
    const cells = CASES.map((one) => middle(runs.filter((w) => w[1] === one && w[2] === name)))
    return `| ${[name, ...cells].join(' | ')} |`
  })
  return [`| ${[runs[0]?.[0], ...CASES].join(' | ')} |`, '|---|--:|--:|--:|', ...rows].join('\n')
}

function middle(runs) {
  const rates = runs.map((words) => Number(words[3])).sort((a, b) => a - b)
  if (!rates.length || !rates.every(Number.isFinite)) return 'failed'
  return `${Math.round(rates[Math.floor(rates.length / 2)])}`
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  console.log(table(readFileSync(0, 'utf8')))
}
