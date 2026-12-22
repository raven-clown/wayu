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

/** The clean data as JSON. The consumer checks it again, so it has to read the same there. */
function wireOf(type: EventType, data: unknown): string | undefined {
  const wire = JSON.stringify(checkEvent(type, data))
  if (wire === undefined) return wire
  let again: string | undefined
  try {
    again = JSON.stringify(checkEvent(type, JSON.parse(wire)))
  } catch {}
  if (again === wire) return wire
  throw new TypeError(
    `Event "${type.name}" reads differently when it arrives. Its schema has to accept its own result as JSON and leave it as it is`,
  )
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
    const { id, time, traceparent, data } = JSON.parse(message) as Envelope
    info = { ...info, id, time, traceparent: nextSpan(traceparent) }
    return { info, data: checkEvent(type, data) }
  } catch (error) {
    return { info, error }
  }
}
