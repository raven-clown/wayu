// Makes the GitHub repository match .github/settings.json.
// Options, topics, labels, rulesets and environments.
// CI runs it on main. By hand, set GITHUB_REPOSITORY and SETTINGS_TOKEN first.
import { readFileSync } from 'node:fs'

const settings = JSON.parse(readFileSync('.github/settings.json', 'utf8'))
const repository = process.env.GITHUB_REPOSITORY
const token = process.env.SETTINGS_TOKEN
if (!repository || !token) {
  console.error(
    'Set GITHUB_REPOSITORY and SETTINGS_TOKEN. The token needs "Administration" and "Issues" write on this repository.',
  )
  process.exit(1)
}

await api('PATCH', '', settings.repository)
console.log('ok: repository options')
await api('PUT', '/topics', { names: settings.topics })
console.log(`ok: ${settings.topics.length} topics`)
const isReportingOn = settings.privateVulnerabilityReporting === true
await api(isReportingOn ? 'PUT' : 'DELETE', '/private-vulnerability-reporting')
console.log(`ok: private vulnerability reporting ${isReportingOn ? 'on' : 'off'}`)
// Alerts must be on before Dependabot can open pull requests that fix them.
const isDependabotOn = settings.dependabotSecurityUpdates === true
await api(isDependabotOn ? 'PUT' : 'DELETE', '/vulnerability-alerts')
await api(isDependabotOn ? 'PUT' : 'DELETE', '/automated-security-fixes')
console.log(`ok: dependabot alerts and security updates ${isDependabotOn ? 'on' : 'off'}`)
await applyLabels(settings.labels)
await applyRulesets(settings.rulesets)
for (const environment of settings.environments) await applyEnvironment(environment)

async function api(method, path, body) {
  const response = await fetch(`https://api.github.com/repos/${repository}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok)
    throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
  return response.status === 204 ? null : response.json()
}

// Labels that are not in the file are deleted, so the file stays the one list.
async function applyLabels(wanted) {
  const current = await api('GET', '/labels?per_page=100')
  const byName = new Map(current.map((label) => [label.name.toLowerCase(), label]))
  for (const label of wanted) {
    const found = byName.get(label.name.toLowerCase())
    const fields = { new_name: label.name, color: label.color, description: label.description }
    if (found) await api('PATCH', `/labels/${encodeURIComponent(found.name)}`, fields)
    else await api('POST', '/labels', label)
    byName.delete(label.name.toLowerCase())
  }
  for (const extra of byName.values())
    await api('DELETE', `/labels/${encodeURIComponent(extra.name)}`)
  console.log(`ok: ${wanted.length} labels, ${byName.size} removed`)
}

async function applyRulesets(wanted) {
  // Rulesets of the organization cannot be changed from here, so leave them out.
  const current = await api('GET', '/rulesets?per_page=100&includes_parents=false')
  for (const ruleset of wanted) {
    const found = current.find((existing) => existing.name === ruleset.name)
    if (found) await api('PUT', `/rulesets/${found.id}`, ruleset)
    else await api('POST', '/rulesets', ruleset)
  }
  const extras = current.filter(
    (existing) => !wanted.some((ruleset) => ruleset.name === existing.name),
  )
  for (const extra of extras) await api('DELETE', `/rulesets/${extra.id}`)
  console.log(`ok: ${wanted.length} rulesets, ${extras.length} removed`)
}

// Only the listed branches and tags may run jobs that use this environment and its secrets.
async function applyEnvironment({ name, branches, tags }) {
  const path = `/environments/${encodeURIComponent(name)}`
  const deploymentBranchPolicy = { protected_branches: false, custom_branch_policies: true }
  await api('PUT', path, { deployment_branch_policy: deploymentBranchPolicy })
  const wanted = [
    ...branches.map((pattern) => ({ name: pattern, type: 'branch' })),
    ...tags.map((pattern) => ({ name: pattern, type: 'tag' })),
  ]
  const { branch_policies: current } = await api('GET', `${path}/deployment-branch-policies`)
  const isSame = (a, b) => a.name === b.name && (a.type ?? 'branch') === b.type
  for (const policy of current) {
    if (!wanted.some((rule) => isSame(policy, rule)))
      await api('DELETE', `${path}/deployment-branch-policies/${policy.id}`)
  }
  for (const rule of wanted) {
    if (!current.some((policy) => isSame(policy, rule)))
      await api('POST', `${path}/deployment-branch-policies`, rule)
  }
  console.log(`ok: environment ${name}`)
}
