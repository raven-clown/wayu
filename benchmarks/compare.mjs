// Fails when one build of Wayu is slower than another. CI runs it for each pull request.
//   node benchmarks/compare.mjs <dist of main> <dist of the branch> [node|bun]
import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PAIRS = 5
const LIMIT = 1.05
// Microseconds. Less than this is noise, and no user can notice it.
const NOISE = 0.05
const PATHS = ['core', 'web', 'node']

/** Equal code can look slower once, so a slower line has to be slower in a second measurement. */
export function check(measure) {
  const first = measure()
  const suspects = compare(first).filter(isSlower)
  if (!suspects.length) return { lines: compare(first), slower: [] }
  const second = measure()
  const again = compare(second)
    .filter(isSlower)
    .map((line) => line.name)
  const lines = compare({
    main: [...first.main, ...second.main],
    branch: [...first.branch, ...second.branch],
  })
  const isConfirmed = ({ name }) => again.includes(name) && suspects.some((s) => s.name === name)
  return { lines, slower: lines.filter(isConfirmed) }
}

/** The table for the job summary. */
export function report({ lines, slower }) {
  const rows = lines.map((line) => {
    const change = (line.branch / line.main - 1) * 100
    const cells = [
      line.name,
      line.main.toFixed(3),
      line.branch.toFixed(3),
      `${change < 0 ? '' : '+'}${change.toFixed(1)}%`,
      slower.includes(line) ? 'slower' : '',
    ]
    return `| ${cells.join(' | ')} |`
  })
  return ['| us per request | main | branch | change | |', '|---|--:|--:|--:|---|', ...rows].join('\n')
}

const isOver = (main, branch) => branch > main * LIMIT && branch - main > NOISE
// One lucky run moves the fastest, a busy minute moves the middle. A slower build moves both.
const isSlower = (line) =>
  isOver(line.main, line.branch) && isOver(line.mainMiddle, line.branchMiddle)

function compare({ main, branch }) {
  const times = (runs, i, path) => runs.map((rows) => rows[i][path]).sort((a, b) => a - b)
  const middle = (sorted) => sorted[Math.floor(sorted.length / 2)]
  return main[0].flatMap((row, i) =>
    PATHS.map((path) => {
      const [mains, branches] = [times(main, i, path), times(branch, i, path)]
      return {
        name: `${row.case} ${path}`,
        main: mains[0],
        branch: branches[0],
        mainMiddle: middle(mains),
        branchMiddle: middle(branches),
      }
    }),
  )
}

/** Both builds take turns and swap who goes first, so a busy moment hits both. */
function measureWith(runtime, folders) {
  const script = fileURLToPath(new URL('overhead.mjs', import.meta.url))
  const runs = { main: [], branch: [] }
  for (let pair = 0; pair < PAIRS; pair++) {
    for (const side of pair % 2 ? ['branch', 'main'] : ['main', 'branch']) {
      const output = execFileSync(runtime, [script, folders[side], '--json'], {
        encoding: 'utf8',
        env: { ROUNDS: '4', ...process.env },
      })
      runs[side].push(JSON.parse(output))
    }
  }
  return runs
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [main, branch, runtime = 'node'] = process.argv.slice(2)
  if (!main || !branch) {
    console.error('usage: compare.mjs <dist of main> <dist of the branch> [node|bun]')
    process.exit(2)
  }
  const result = check(() => measureWith(runtime, { main, branch }))
  console.log(`### Time per request on ${runtime}\n\n${report(result)}\n`)
  if (result.slower.length) {
    console.log(`Slower than main by more than 5%: ${result.slower.map((l) => l.name).join(', ')}.`)
    process.exitCode = 1
  }
}
