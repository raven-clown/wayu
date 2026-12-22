import type { In } from '../schema/standard.ts'
import type { Broker, Stop } from './broker.ts'
import { consume, type Observer } from './consume.ts'
import { seal } from './envelope.ts'
import type { Consumer, EventType } from './event.ts'

export interface PublishOptions {
  /** Default: a random id. */
  id?: string
  /** The request or event that caused this one. Passes the trace on. */
  from?: { readonly traceparent: string }
}

export interface Bus {
  readonly broker: Broker
  /** Returns the event id. */
  publish<E extends EventType>(
    type: E,
    data: In<E['data']>,
    options?: PublishOptions,
  ): Promise<string>
  /** @internal */
  _listen(group: string, consumers: readonly Consumer[], observer: Observer): Promise<Stop>
}

/** Connects events to a broker. Start with `memoryBroker()` and swap it when you split. */
export function createBus(broker: Broker, { source = 'app' }: { source?: string } = {}): Bus {
  return {
    broker,
    async publish(type, data, { id = crypto.randomUUID(), from } = {}) {
      const message = seal(type, data, { id, source, parent: from?.traceparent })
      await broker.publish(type.name, message)
      return id
    },
    async _listen(group, consumers, observer) {
      const closing = new AbortController()
      const stops: Stop[] = []
      const stop = async () => {
        closing.abort()
        await Promise.all(stops.map((end) => end()))
      }
      try {
        for (const consumer of consumers) {
          stops.push(await consume(broker, group, consumer, observer, closing.signal))
        }
      } catch (error) {
        // The app does not start, so the ones that did subscribe must not go on.
        await stop().catch(() => {})
        throw error
      }
      return stop
    },
  }
}
