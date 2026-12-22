import { nextSpan } from '../base/trace.ts'
import { checkEvent, type EventInfo, type EventType } from './event.ts'

/** CloudEvents 1.0 as JSON, so other systems can read it too. */
interface Envelope {
  specversion: '1.0'
  id: string
  source: string
  type: string
  time: string
  datacontenttype: 'application/json'
  traceparent: string
  data: unknown
}

interface Meta {
  id: string
  source: string
  parent: string | undefined
}

/** Checks the data and wraps it for sending. */
export function seal(type: EventType, data: unknown, { id, source, parent }: Meta): string {
  const head: Omit<Envelope, 'data'> = {
    specversion: '1.0',
    id,
    source,
    type: type.name,
    time: new Date().toISOString(),
    datacontenttype: 'application/json',
    traceparent: nextSpan(parent),
  }
  const wire = wireOf(type, data)
  const text = JSON.stringify(head)
  return wire === undefined ? text : `${text.slice(0, -1)},"data":${wire}}`
}

/** The clean data as JSON. The consumer checks it again, so it has to pass there too. */
function wireOf(type: EventType, data: unknown): string | undefined {
  const wire = JSON.stringify(checkEvent(type, data))
  try {
    checkEvent(type, wire === undefined ? undefined : JSON.parse(wire))
  } catch (cause) {
    const reason = `Event "${type.name}" cannot be read by its consumers, because its schema refuses its own result as JSON`
    throw new TypeError(`${reason}: ${(cause as Error).message}`, { cause })
  }
  return wire
}

interface Opened {
  info: EventInfo
  data?: unknown
  error?: unknown
}

/** Never throws. A broken message still gets an `info` for the error report. */
export function open(type: EventType, message: string): Opened {
  let info: EventInfo = {
    id: 'unknown',
    name: type.name,
    time: '',
    attempt: 1,
    traceparent: nextSpan(undefined),
  }
  try {
    // Other systems write here too, so only the data is known to be right.
    const { id, time, traceparent, data } = JSON.parse(message) as Partial<Record<string, unknown>>
    const hasId = typeof id === 'string' || typeof id === 'number'
    info = { ...info, id: hasId ? String(id) : info.id, time: toTime(time) }
    if (typeof traceparent === 'string') info = { ...info, traceparent: nextSpan(traceparent) }
    const clean = checkEvent(type, data)
    // Handlers skip an id they have seen, so two events must never share one.
    return { info: hasId ? info : { ...info, id: crypto.randomUUID() }, data: clean }
  } catch (error) {
    return { info, error }
  }
}

function toTime(time: unknown): string {
  if (typeof time === 'string') return time
  const date = new Date(typeof time === 'number' ? time : Number.NaN)
  return Number.isNaN(date.getTime()) ? '' : date.toISOString()
}
