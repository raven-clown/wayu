import type { Stop } from '../events/broker.ts'
import type { Bus } from '../events/bus.ts'
import type { Observer } from '../events/consume.ts'
import type { Module } from './module.ts'

export interface Readiness {
  ok: boolean
  checks: Record<string, boolean>
}

/** Starts and stops modules, their event handlers and the bus, in a safe order. */
export function createLifecycle(
  modules: readonly Module[],
  bus: Bus | undefined,
  observer: Observer,
) {
  checkModules(modules, bus)
  let started: Module[] = []
  let consumers: Stop[] = []

  const stop = async () => {
    const stopping = { consumers, modules: started.reverse() }
    started = []
    consumers = []
    await Promise.all(stopping.consumers.map((end) => end()))
    for (const m of stopping.modules) {
      // One broken module must not keep the others from closing.
      try {
        await m.stop?.()
      } catch (error) {
        console.error(error)
      }
    }
    await bus?.broker.close()
  }

  const start = async () => {
    try {
      for (const m of modules) {
        started.push(m)
        await m.start?.()
      }
      for (const { name, consumers: list } of modules) {
        if (bus && list?.length) consumers.push(await bus._listen(name, list, observer))
      }
    } catch (error) {
      await stop().catch(() => {})
      throw error
    }
  }

  const ready = async (): Promise<Readiness> => {
    const checks: Record<string, boolean> = {}
    const run = async (name: string, check: () => unknown) => {
      let isReady = false
      try {
        isReady = (await check()) !== false
      } catch {}
      // A module may be called "bus" too. Then both have to be ready.
      checks[name] = isReady && checks[name] !== false
    }
    const all = modules.flatMap((m) => (m.ready ? [run(m.name, m.ready)] : []))
    if (bus) all.push(run('bus', () => bus.broker.ready()))
    await Promise.all(all)
    return { ok: Object.values(checks).every(Boolean), checks }
  }

  return { start, stop, ready }
}

function checkModules(modules: readonly Module[], bus: Bus | undefined) {
  const names = new Set<string>()
  for (const { name, consumers = [] } of modules) {
    if (names.has(name)) throw new Error(`Module "${name}" is listed twice`)
    names.add(name)
    if (consumers.length && !bus) {
      throw new Error(`Module "${name}" has consumers, so the app needs a "bus"`)
    }
    const keys = consumers.map((x) => `${x.event.name} ${x.options.name ?? ''}`)
    const twice = consumers.find((_, i) => keys.indexOf(keys[i]!) !== i)
    if (twice) {
      throw new Error(
        `Module "${name}" listens to "${twice.event.name}" twice. Give one of them a "name"`,
      )
    }
  }
}
