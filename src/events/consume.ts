import type { Broker, Stop } from './broker.ts'
import { open } from './envelope.ts'
import type { Consumer, EventInfo } from './event.ts'

export interface Observer {
  onError(error: unknown, info: EventInfo): void
  onResult(event: string, consumer: string, result: 'ok' | 'dead'): void
}

const MAX_BACKOFF = 60_000

/** Subscribes one consumer. Adds checks, retries and dead letters to the broker. */
export function consume(
  broker: Broker,
  group: string,
  { event, options, handler }: Consumer,
  observer: Observer,
  closing: AbortSignal,
): Promise<Stop> {
  const { name, retries = 5, backoff = 200, concurrency = 10 } = options
  const consumer = name ? `${group}.${name}` : group

  const bury = async (message: string, info: EventInfo, error: unknown) => {
    observer.onError(error, info)
    await broker.publish(`${event.name}.dead.${consumer}`, message)
    observer.onResult(event.name, consumer, 'dead')
  }

  /** Waits before the next try. When shutting down, hands the message back instead. */
  const pause = async (attempt: number, error: unknown) => {
    if (closing.aborted) throw error
    await waitOrAbort(backoffFor(attempt, backoff), closing)
    if (closing.aborted) throw error
  }

  /** The last try may have changed its data, so the next one gets its own. */
  const readAgain = (message: string) => {
    const { data, error } = open(event, message)
    if (error) throw error
    return data
  }

  const work = async (message: string, info: EventInfo, data: unknown) => {
    for (let attempt = 1; ; attempt++) {
      try {
        await handler(attempt === 1 ? data : readAgain(message), { ...info, attempt })
        return observer.onResult(event.name, consumer, 'ok')
      } catch (error) {
        if (attempt > retries) return bury(message, { ...info, attempt }, error)
        await pause(attempt, error)
      }
    }
  }

  return broker.subscribe(event.name, consumer, concurrency, async (message, deliveries) => {
    const { info, data, error } = open(event, message)
    // Trying again cannot fix a message that is not valid.
    if (error) return bury(message, info, error)
    // A message that never finishes is most likely killing the process.
    if (deliveries > retries + 1) {
      const reason = `Event "${event.name}" was delivered ${deliveries} times and never finished`
      return bury(message, info, new Error(reason))
    }
    return work(message, info, data)
  })
}

/** Doubles each time. The random part keeps processes from retrying together. */
const backoffFor = (attempt: number, base: number) =>
  Math.min(base * 2 ** (attempt - 1), MAX_BACKOFF) * (0.5 + Math.random() / 2)

/** Ends early when the signal aborts. Leaves no timer and no listener behind. */
const waitOrAbort = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done, { once: true })
  })
