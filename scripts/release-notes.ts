// Writes the GitHub release notes for a tag from its section in CHANGELOG.md.
// Every line gets its author and pull request, plus security advisories and dependency updates.
//   node scripts/release-notes.ts v0.1.1           needs the full git history and GITHUB_TOKEN
//   node scripts/release-notes.ts --check v0.1.1   only checks that the section exists
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export interface Group {
  heading: string
  items: string[]
  /** The first line of each item as written, which git history can find even when it wraps. */
  firstLines: string[]
}
export interface Section {
  intro: string[]
  groups: Group[]
}
export interface Credit {
  author: string
  pr?: number
  sha?: string
}
export interface Advisory {
  id: string
  url: string
  summary: string
  cve?: string
}
export interface Release {
  repo: string
  version: string
  previous?: string
  section: Section
  credits: Map<string, Credit>
  advisories: Advisory[]
  dependencies: { title: string; pr: number }[]
  newContributors: { login: string; pr: number }[]
}

const MAINTAINERS = ['raven-clown']
const SECURITY = 'Security'

const isHeading = (line: string, version: string) =>
  line === `## ${version}` || line.startsWith(`## ${version} `)

/** The part of the changelog under `## <version>`, without the leading `v`.
 * A final version also takes the lines of its pre-releases, such as `## 0.2.0-rc.1`, but not
 * their intro. A line written in both shows once. */
export function parseSection(
  changelog: string,
  version: string,
  withPreReleases = true,
): Section | undefined {
  const lines = changelog.split(/\r?\n/)
  if (!lines.some((line) => isHeading(line, version))) return undefined
  const isFinal = withPreReleases && !version.includes('-')
  const section: Section = { intro: [], groups: [] }
  lines.forEach((line, i) => {
    const isOwn = isHeading(line, version)
    if (isOwn || (isFinal && line.startsWith(`## ${version}-`)))
      readGroups(lines.slice(i + 1), section, isOwn)
  })
  for (const group of section.groups) {
    const keep = group.items.map((item, i) => group.items.indexOf(item) === i)
    group.items = group.items.filter((_, i) => keep[i])
    group.firstLines = group.firstLines.filter((_, i) => keep[i])
  }
  return section
}

// Groups with the same heading become one.
function groupFor(section: Section, heading: string): Group {
  const known = section.groups.find((group) => group.heading === heading)
  if (known) return known
  const group = { heading, items: [], firstLines: [] }
  section.groups.push(group)
  return group
}

// Adds the lines up to the next `## ` heading.
function readGroups(lines: string[], section: Section, takeIntro: boolean) {
  let group: Group | undefined
  for (const line of lines) {
    if (line.startsWith('## ')) return
    if (line.startsWith('### ')) group = groupFor(section, line.slice(4).trim())
    else if (line.startsWith('- ') && group) {
      group.items.push(line.slice(2).trim())
      group.firstLines.push(line.trimEnd())
    } else if (/^\s+\S/.test(line) && group?.items.length)
      group.items[group.items.length - 1] += ` ${line.trim()}`
    else if (line.trim() && !group && takeIntro) section.intro.push(line.trim())
  }
}

function credit(found: Credit | undefined): string {
  if (!found) return ''
  const where = found.pr ? `#${found.pr}` : found.sha?.slice(0, 7)
  return where ? ` by @${found.author} in ${where}` : ` by @${found.author}`
}

function advisoryLine(advisory: Advisory): string {
  const cve = advisory.cve ? ` (${advisory.cve})` : ''
  return `- [${advisory.id}](${advisory.url})${cve}: ${advisory.summary}`
}

/** Notes shaped like GitHub's own: groups, credits, new contributors, full changelog. */
export function buildNotes(release: Release): string {
  const out = ["## What's Changed", '']
  if (release.section.intro.length) out.push(release.section.intro.join(' '), '')
  const security = release.section.groups.find((group) => group.heading === SECURITY)
  const groups = [
    { heading: SECURITY, items: security?.items ?? [], firstLines: [] },
    ...release.section.groups.filter((group) => group !== security),
  ]
  for (const group of groups) {
    const lines = group.items.map((item) => `- ${item}${credit(release.credits.get(item))}`)
    if (group.heading === SECURITY) lines.unshift(...release.advisories.map(advisoryLine))
    if (lines.length) out.push(`### ${group.heading}`, '', ...lines, '')
  }
  if (release.dependencies.length) {
    const lines = release.dependencies.map((dep) => `- ${dep.title} in #${dep.pr}`)
    out.push('### Dependencies', '', ...lines, '')
  }
  if (release.newContributors.length) {
    const lines = release.newContributors.map(
      (person) => `- @${person.login} made their first contribution in #${person.pr}`,
    )
    out.push('## New Contributors', '', ...lines, '')
  }
  const tag = `v${release.version}`
  const base = `https://github.com/${release.repo}`
  const full = release.previous
    ? `${base}/compare/${release.previous}...${tag}`
    : `${base}/commits/${tag}`
  out.push(`**Full Changelog**: ${full}`)
  return `${out.join('\n')}\n`
}

/** True when an advisory's patched versions name this version, such as "0.1.1" or ">= 0.1.1". */
export function isPatchedIn(patched: string, version: string): boolean {
  return patched.split(',').some((part) => part.replace(/^[\s>=]+/, '').trim() === version)
}

function git(dir: string, ...args: string[]): string {
  const options = { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 } as const
  return execFileSync('git', args, options).trim()
}

async function github(path: string): Promise<any> {
  const token = process.env.GITHUB_TOKEN
  const response = await fetch(`https://api.github.com${path}`, {
    headers: {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  })
  if (!response.ok) throw new Error(`GET ${path}: ${response.status} ${await response.text()}`)
  return response.json()
}

// A failed lookup costs one credit, never the whole notes.
async function tryGitHub(path: string, lost: string): Promise<any> {
  try {
    return await github(path)
  } catch (error) {
    console.error(`warning: ${lost} left out: ${(error as Error).message}`)
    return undefined
  }
}

// A final release compares with the last final release, so its notes cover every pre-release too.
function previousTag(dir: string, tag: string): string | undefined {
  try {
    const finalOnly = tag.includes('-') ? [] : ['--exclude', 'v*-*']
    const args = ['describe', '--tags', '--abbrev=0', '--match', 'v*', ...finalOnly, `${tag}^`]
    return execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return undefined
  }
}

const prOf = (subject: string) => Number(/\(#(\d+)\)$/.exec(subject)?.[1] ?? 0)

/** Who added each changelog line: the pull request of its commit, or the commit itself. */
async function creditLines(ctx: Context, groups: Group[]) {
  const { repo, dir, range, pull } = ctx
  const credits = new Map<string, Credit>()
  const pairs = groups.flatMap((group) => group.items.map((item, i) => [item, group.firstLines[i]]))
  for (const [item = '', firstLine = item] of pairs) {
    const format = '--format=%H%x1f%s'
    // The whole line must match, so a longer line that starts the same gets no credit for it.
    const exact = `^${firstLine.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[[:space:]]*$`
    const log = git(
      dir,
      'log',
      '--reverse',
      format,
      '--pickaxe-regex',
      '-S',
      exact,
      range,
      '--',
      'CHANGELOG.md',
    )
    const [sha, subject = ''] = (log.split('\n')[0] ?? '').split('\x1f')
    if (!sha) continue
    const pr = prOf(subject)
    const author = pr ? (await pull(pr))?.user?.login : undefined
    if (author) credits.set(item, { author, pr })
    else {
      const login = (await tryGitHub(`/repos/${repo}/commits/${sha}`, `credit for ${sha}`))?.author
        ?.login
      if (login) credits.set(item, { author: login, sha })
    }
  }
  return credits
}

/** Dependabot pull requests, and the pull requests of everyone else by author. */
async function pullRequests({ dir, range, pull }: Context) {
  const dependencies: Release['dependencies'] = []
  const authors = new Map<string, number[]>()
  for (const subject of git(dir, 'log', '--reverse', '--format=%s', range).split('\n')) {
    const pr = prOf(subject)
    const login: string | undefined = pr ? (await pull(pr))?.user?.login : undefined
    if (!login) continue
    if (login === 'dependabot[bot]')
      dependencies.push({ title: subject.replace(/\s*\(#\d+\)$/, ''), pr })
    else authors.set(login, [...(authors.get(login) ?? []), pr])
  }
  return { dependencies, authors }
}

async function firstTimers(repo: string, authors: Map<string, number[]>) {
  const found: Release['newContributors'] = []
  for (const [login, prs] of authors) {
    if (MAINTAINERS.includes(login) || login.endsWith('[bot]')) continue
    const q = encodeURIComponent(`repo:${repo} is:pr is:merged author:${login}`)
    const path = `/search/issues?sort=created&order=asc&per_page=1&q=${q}`
    const first = (await tryGitHub(path, `the first pull request of @${login}`))?.items?.[0]
    if (first && prs.includes(first.number)) found.push({ login, pr: first.number })
  }
  return found
}

interface Context {
  repo: string
  dir: string
  range: string
  pull: (n: number) => Promise<any>
}

/** Reads git history in `dir` and the GitHub API. Tests point `dir` at a temporary repository. */
export async function collect(
  repo: string,
  tag: string,
  section: Section,
  dir = '.',
): Promise<Release> {
  const version = tag.replace(/^v/, '')
  const previous = previousTag(dir, tag)
  const range = previous ? `${previous}..${tag}` : tag
  const pulls = new Map<number, Promise<any>>()
  // A "(#n)" that names an issue, or a deleted pull request, is left out with a warning.
  const pull = (n: number) => {
    if (!pulls.has(n)) pulls.set(n, tryGitHub(`/repos/${repo}/pulls/${n}`, `#${n}`))
    return pulls.get(n)!
  }
  const ctx: Context = { repo, dir, range, pull }
  const { dependencies, authors } = await pullRequests(ctx)
  return {
    repo,
    version,
    ...(previous ? { previous } : {}),
    section,
    credits: await creditLines(ctx, section.groups),
    advisories: await advisories(repo, version),
    dependencies,
    newContributors: await firstTimers(repo, authors),
  }
}

async function advisories(repo: string, version: string): Promise<Advisory[]> {
  try {
    const path = `/repos/${repo}/security-advisories?state=published&per_page=100`
    const list: any[] = await github(path)
    return list
      .filter((a) =>
        a.vulnerabilities?.some((v: any) => isPatchedIn(v.patched_versions ?? '', version)),
      )
      .map((a) => ({
        id: a.ghsa_id,
        url: a.html_url,
        summary: a.summary,
        ...(a.cve_id ? { cve: a.cve_id } : {}),
      }))
  } catch (error) {
    console.error(`warning: security advisories left out: ${(error as Error).message}`)
    return []
  }
}

async function main(args: string[]) {
  const isCheck = args[0] === '--check'
  const tag = isCheck ? args[1] : args[0]
  if (!tag?.startsWith('v')) throw new Error('Give the tag, such as v0.1.1')
  const changelog = readFileSync('CHANGELOG.md', 'utf8')
  // The version's own heading needs a line, so lines left under Unreleased after an rc show up.
  const own = parseSection(changelog, tag.slice(1), false)
  if (!own?.groups.some((group) => group.items.length))
    throw new Error(`CHANGELOG.md needs a "## ${tag.slice(1)}" section with at least one line`)
  const section = parseSection(changelog, tag.slice(1))!
  if (isCheck) return console.log(`ok: CHANGELOG.md has ${tag.slice(1)}`)
  const repo = process.env.GITHUB_REPOSITORY
  if (!repo) throw new Error('Set GITHUB_REPOSITORY, such as raven-clown/wayux')
  process.stdout.write(buildNotes(await collect(repo, tag, section)))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error: Error) => {
    console.error(`release-notes: ${error.message}`)
    process.exit(1)
  })
}
