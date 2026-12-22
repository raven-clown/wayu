import type { Broker, MessageHandler } from './broker.ts'

export interface MemoryBroker extends Broker {
  /** Events that failed every try. */
  readonly dead: { topic: string; message: string }[]
}

/** For development and tests. Runs in one process and loses waiting events when that stops. */
export function memoryBroker(): MemoryBroker {
  const topics = new Map<string, Map<string, Queue[]>>()
  const dead: MemoryBroker['dead'] = []
  return {
    dead,
    async publish(topic, message) {
      if (topic.includes('.dead.')) dead.push({ topic, message })
      // One member of each group gets it: the newest.
      for (const queues of topics.get(topic)?.values() ?? []) queues.at(-1)?.push(message)
    },
    async subscribe(topic, group, concurrency, handle) {
      const groups = topics.get(topic) ?? new Map<string, Queue[]>()
      const queue = new Queue(concurrency, handle)
      topics.set(topic, groups.set(group, [...(groups.get(group) ?? []), queue]))
      return async () => {
        const others = () => groups.get(group)!.filter((other) => other !== queue)
        // Another member takes over at once. The last one also finishes what still comes in.
        if (others().length) groups.set(group, others())
        await queue.drain()
        groups.set(group, others())
      }
    },
    ready: async () => true,
    close: async () => {},
  }
}

class Queue {
  readonly #concurrency: number
  readonly #handle: MessageHandler
  readonly #waiting: string[] = []
  readonly #running = new Set<Promise<void>>()

  constructor(concurrency: number, handle: MessageHandler) {
    this.#concurrency = concurrency
    this.#handle = handle
  }

  push(message: string) {
    this.#waiting.push(message)
    this.#fill()
  }

  async drain() {
    while (this.#running.size) await Promise.all(this.#running)
  }

  #fill() {
    while (this.#waiting.length && this.#running.size < this.#concurrency) {
      const job: Promise<void> = this.#work(this.#waiting.shift()!).then(() => {
        this.#running.delete(job)
        this.#fill()
      })
      this.#running.add(job)
    }
  }

  async #work(message: string) {
    await null // lets `publish` return before the work starts
    await this.#handle(message, 1).catch(() => {})
  }
}
