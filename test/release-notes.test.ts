import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  buildNotes,
  collect,
  isPatchedIn,
  parseSection,
  type Release,
} from '../scripts/release-notes.ts'

const CHANGELOG = `# Changelog

## 0.2.0 (2027-01-10)

Faster on every runtime.

### Added

- \`status\` on routes.
- \`redirect()\` that
  keeps the query.

### Security

- The docs page sends a Content-Security-Policy.

## 0.1.0

### Added

- The first release.
`

const empty = (section: Release['section'], extra: Partial<Release> = {}): Release => ({
  repo: 'raven-clown/wayux',
  version: '0.2.0',
  section,
  credits: new Map(),
  advisories: [],
  dependencies: [],
  newContributors: [],
  ...extra,
})

test('release notes take only the lines of their own version', () => {
  assert.deepEqual(parseSection(CHANGELOG, '0.2.0'), {
    intro: ['Faster on every runtime.'],
    groups: [
      {
        heading: 'Added',
        items: ['`status` on routes.', '`redirect()` that keeps the query.'],
        firstLines: ['- `status` on routes.', '- `redirect()` that'],
      },
      {
        heading: 'Security',
        items: ['The docs page sends a Content-Security-Policy.'],
        firstLines: ['- The docs page sends a Content-Security-Policy.'],
      },
    ],
  })
  assert.equal(parseSection(CHANGELOG, '0.1.0')?.groups[0]?.items[0], 'The first release.')
})

test('a missing or partly matching version has no section', () => {
  assert.equal(parseSection(CHANGELOG, '0.3.0'), undefined)
  assert.equal(parseSection(CHANGELOG, '0.1'), undefined)
  assert.equal(parseSection(CHANGELOG, '0.2'), undefined)
})

test('a final release takes the lines of its pre-releases, each once, without their intro', () => {
  const changelog = `## 0.2.0

Final intro.

### Added

- Final line.
- Rc line.

## 0.2.0-rc.1 (2027-01-02)

Pre-release intro.

### Added

- Rc line.

### Fixed

- Rc fix.

## 0.1.0

### Added

- Old line.
`
  assert.deepEqual(parseSection(changelog, '0.2.0'), {
    intro: ['Final intro.'],
    groups: [
      {
        heading: 'Added',
        items: ['Final line.', 'Rc line.'],
        firstLines: ['- Final line.', '- Rc line.'],
      },
      { heading: 'Fixed', items: ['Rc fix.'], firstLines: ['- Rc fix.'] },
    ],
  })
  assert.deepEqual(parseSection(changelog, '0.2.0', false)?.groups, [
    {
      heading: 'Added',
      items: ['Final line.', 'Rc line.'],
      firstLines: ['- Final line.', '- Rc line.'],
    },
  ])
  assert.deepEqual(parseSection(changelog, '0.2.0-rc.1')?.intro, ['Pre-release intro.'])
  assert.deepEqual(parseSection(changelog, '0.2.0-rc.1')?.groups[0]?.items, ['Rc line.'])
  assert.equal(parseSection(changelog, '0.2.0-rc.2'), undefined)
})

test('the changelog reads the same with Windows line endings', () => {
  const crlf = CHANGELOG.replaceAll('\n', '\r\n')
  assert.deepEqual(parseSection(crlf, '0.2.0'), parseSection(CHANGELOG, '0.2.0'))
})

test('release notes credit each line and put security first', () => {
  const section = parseSection(CHANGELOG, '0.2.0')!
  const release = empty(section, {
    previous: 'v0.1.0',
    credits: new Map([
      ['`status` on routes.', { author: 'mali', pr: 12 }],
      [
        'The docs page sends a Content-Security-Policy.',
        { author: 'raven-clown', sha: 'abcdef1234' },
      ],
    ]),
    advisories: [
      {
        id: 'GHSA-xxxx-yyyy-zzzz',
        url: 'https://example.com/a',
        summary: 'Path escape',
        cve: 'CVE-2027-1',
      },
    ],
    dependencies: [{ title: 'chore(deps): bump the tools group', pr: 14 }],
    newContributors: [{ login: 'mali', pr: 12 }],
  })
  assert.equal(
    buildNotes(release),
    `## What's Changed

Faster on every runtime.

### Security

- [GHSA-xxxx-yyyy-zzzz](https://example.com/a) (CVE-2027-1): Path escape
- The docs page sends a Content-Security-Policy. by @raven-clown in abcdef1

### Added

- \`status\` on routes. by @mali in #12
- \`redirect()\` that keeps the query.

### Dependencies

- chore(deps): bump the tools group in #14

## New Contributors

- @mali made their first contribution in #12

**Full Changelog**: https://github.com/raven-clown/wayux/compare/v0.1.0...v0.2.0
`,
  )
})

test('an advisory gets a security group even when the changelog has none', () => {
  const section = { intro: [], groups: [{ heading: 'Fixed', items: ['A fix.'], firstLines: [] }] }
  const advisory = { id: 'GHSA-1', url: 'https://example.com/1', summary: 'Bad' }
  const notes = buildNotes(empty(section, { advisories: [advisory] }))
  assert.match(notes, /### Security\n\n- \[GHSA-1\]\(https:\/\/example\.com\/1\): Bad\n\n### Fixed/)
})

test('the first release links to its commits and leaves out empty groups', () => {
  const notes = buildNotes(
    empty(
      { intro: [], groups: [{ heading: 'Fixed', items: ['A fix.'], firstLines: [] }] },
      {
        version: '0.1.1',
      },
    ),
  )
  assert.match(notes, /### Fixed\n\n- A fix\.\n/)
  assert.doesNotMatch(notes, /Security|New Contributors|Dependencies/)
  assert.match(notes, /commits\/v0\.1\.1$/m)
})

test('an advisory counts only when it names this version as patched', () => {
  assert.equal(isPatchedIn('0.1.1', '0.1.1'), true)
  assert.equal(isPatchedIn('>= 0.1.1', '0.1.1'), true)
  assert.equal(isPatchedIn('0.0.9, 0.1.1', '0.1.1'), true)
  assert.equal(isPatchedIn('0.1.10', '0.1.1'), false)
  assert.equal(isPatchedIn('', '0.1.1'), false)
})

// A small repository whose history looks like the real one: squash merges end in "(#n)".
function repository() {
  const dir = mkdtempSync(join(tmpdir(), 'wayux-notes-'))
  const run = (...args: string[]) =>
    execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim()
  const config = [
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@example.com',
    '-c',
    'commit.gpgsign=false',
  ]
  const commit = (message: string, changelog: string, other = '') => {
    writeFileSync(join(dir, 'CHANGELOG.md'), changelog)
    writeFileSync(join(dir, 'other.txt'), other)
    run('add', '.')
    run(...config, 'commit', '-q', '--allow-empty', '-m', message)
    return run('rev-parse', 'HEAD')
  }
  run('init', '-q')
  const head = '# Changelog\n\n## Unreleased\n\n### Added\n\n'
  commit('first', `${head}- Old line.\n`)
  run(...config, 'tag', 'v0.1.0')
  // #12 adds a longer line that starts like the wrapped line of the next commit.
  const symbols = '- `a|b` (x) [y] {z} $HOME ^ + ? * \\w \\\n'
  const added = `${head}- Old line.\n- \`status\` on routes.\n- Refuses \`..\` and dots in names.\n${symbols}`
  commit('feat: add status (#12)', added)
  const direct = commit('fix: refuse dot params', `${added}- Refuses \`..\` and\n  \`.\` params.\n`)
  run(...config, 'tag', 'v0.2.0-rc.1')
  const latest = readFileSync(join(dir, 'CHANGELOG.md'), 'utf8')
  commit('chore(deps): bump the tools group (#14)', latest, 'bumped')
  commit('docs: explain status (#15)', `${latest}- Docs for status.\n`, 'bumped')
  const issue = commit(
    'fix: the number names an issue (#99)',
    `${latest}- Docs for status.\n- Issue line.\n`,
    'issue',
  )
  const final = readFileSync(join(dir, 'CHANGELOG.md'), 'utf8').replace('## Unreleased', '## 0.2.0')
  commit('chore: release 0.2.0', final, 'bumped')
  run(...config, 'tag', 'v0.2.0')
  return { dir, direct, issue, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const USERS: Record<string, string> = { 12: 'mali', 14: 'dependabot[bot]', 15: 'newbie' }
const ADVISORIES = [
  {
    ghsa_id: 'GHSA-aaaa',
    html_url: 'https://example.com/aaaa',
    summary: 'Dot params reach other routes',
    cve_id: 'CVE-2027-2',
    vulnerabilities: [{ patched_versions: '0.2.0' }],
  },
  { ghsa_id: 'GHSA-later', vulnerabilities: [{ patched_versions: '0.3.0' }] },
]

// Pull request 99 does not exist, as when a commit names an issue.
function answer(path: string, advisoriesFail: boolean): Response {
  const pr = /\/pulls\/(\d+)$/.exec(path)?.[1]
  const login = pr && USERS[pr]
  if (pr) return login ? json({ user: { login } }) : json({}, 404)
  if (path.includes('/commits/')) return json({ author: { login: 'raven-clown' } })
  if (path.startsWith('/search/issues'))
    return json({ items: [{ number: path.includes('newbie') ? 15 : 3 }] })
  if (path.includes('/security-advisories'))
    return advisoriesFail ? json({ message: 'no' }, 403) : json(ADVISORIES)
  return json({ message: `unexpected ${path}` }, 404)
}

function fakeGitHub(advisoriesFail = false) {
  const asked: string[] = []
  const original = globalThis.fetch
  globalThis.fetch = (async (input: string | URL) => {
    const url = new URL(String(input))
    asked.push(url.pathname + url.search)
    return answer(url.pathname + url.search, advisoriesFail)
  }) as typeof fetch
  return { asked, restore: () => (globalThis.fetch = original) }
}

test('collect credits pull requests and direct commits from git history', async () => {
  const repo = repository()
  const api = fakeGitHub()
  const warn = console.error
  const warnings: string[] = []
  console.error = (message: string) => warnings.push(message)
  try {
    const section = parseSection(readFileSync(join(repo.dir, 'CHANGELOG.md'), 'utf8'), '0.2.0')!
    const release = await collect('o/r', 'v0.2.0', section, repo.dir)
    // The final release skips the pre-release tag, so its notes cover the whole cycle.
    assert.equal(release.previous, 'v0.1.0')
    assert.equal(release.version, '0.2.0')
    assert.deepEqual(Object.fromEntries(release.credits), {
      '`status` on routes.': { author: 'mali', pr: 12 },
      'Refuses `..` and dots in names.': { author: 'mali', pr: 12 },
      '`a|b` (x) [y] {z} $HOME ^ + ? * \\w \\': { author: 'mali', pr: 12 },
      'Refuses `..` and `.` params.': { author: 'raven-clown', sha: repo.direct },
      'Docs for status.': { author: 'newbie', pr: 15 },
      // "(#99)" names an issue, so the line is credited through its commit instead.
      'Issue line.': { author: 'raven-clown', sha: repo.issue },
    })
    assert.deepEqual(release.dependencies, [{ title: 'chore(deps): bump the tools group', pr: 14 }])
    assert.deepEqual(release.newContributors, [{ login: 'newbie', pr: 15 }])
    assert.deepEqual(release.advisories, [
      {
        id: 'GHSA-aaaa',
        url: 'https://example.com/aaaa',
        summary: 'Dot params reach other routes',
        cve: 'CVE-2027-2',
      },
    ])
    assert.equal(api.asked.filter((path) => path.endsWith('/pulls/12')).length, 1)
    assert.match(warnings.join('\n'), /#99 left out/)
  } finally {
    console.error = warn
    api.restore()
    repo.cleanup()
  }
})

test('a pre-release compares with the tag before it', async () => {
  const repo = repository()
  const api = fakeGitHub()
  try {
    const section = { intro: [], groups: [] }
    const release = await collect('o/r', 'v0.2.0-rc.1', section, repo.dir)
    assert.equal(release.previous, 'v0.1.0')
    assert.deepEqual(release.dependencies, [])
    assert.deepEqual(release.newContributors, [])
  } finally {
    api.restore()
    repo.cleanup()
  }
})

test('collect still writes notes when advisories cannot be read', async () => {
  const repo = repository()
  const api = fakeGitHub(true)
  const warn = console.error
  const warnings: string[] = []
  console.error = (message: string) => warnings.push(message)
  try {
    const section = parseSection(readFileSync(join(repo.dir, 'CHANGELOG.md'), 'utf8'), '0.2.0')!
    const release = await collect('o/r', 'v0.2.0', section, repo.dir)
    assert.deepEqual(release.advisories, [])
    assert.match(warnings.join('\n'), /security advisories left out/)
    assert.match(buildNotes(release), /- `status` on routes\. by @mali in #12/)
  } finally {
    console.error = warn
    api.restore()
    repo.cleanup()
  }
})

const titleRule = () => {
  const workflow = readFileSync('.github/workflows/pr-title.yml', 'utf8')
  return new RegExp(/pattern='([^']+)'/.exec(workflow)![1]!)
}

test('pull request titles follow the commit style', () => {
  const rule = titleRule()
  for (const title of [
    'fix: keep cors headers on errors',
    'feat(client)!: drop the old option',
    'chore(deps): bump the actions group with 2 updates',
    'S-2: drop the response init',
    'M0-3: publish to npm',
    'docs: `t.file` examples',
    'Revert "fix: keep cors headers on errors"',
  ])
    assert.match(title, rule, title)
  for (const title of [
    'Fix the bug',
    'fix: Keep it',
    'fix:no space',
    'wip',
    'Update README.md',
    'Revert the cors change',
  ])
    assert.doesNotMatch(title, rule, title)
})
