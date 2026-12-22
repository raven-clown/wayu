import { sleep } from '../base/promise.ts'
import type { Broker, MessageHandler, Stop } from '../events/broker.ts'

/** The part of an `ioredis` client this needs. */
export interface RedisLike {
  call(command: string, ...args: (string | number)[]): Promise<any>
  duplicate(): RedisLike
  disconnect(): void
}

export interface RedisBrokerOptions {
  /** Goes before every stream name. Default: `events:`. */
  prefix?: string
  /** Streams are cut to about this many entries, read or not. Default: 1,000,000. */
  maxLength?: number
  /** Work of a silent process is taken over after this many ms. Default: 30,000. */
  takeover?: number
}

const PING_TIMEOUT = 1_000
const MAX_BLOCK = 1_000
const RECONNECT_DELAY = 500

/** Durable events on Redis Streams, Redis 6.2 or newer: `redisBroker(new Redis(url))`. */
export function redisBroker(redis: RedisLike, options: RedisBrokerOptions = {}): Broker {
  const { prefix = 'events:', maxLength = 1_000_000, takeover = 30_000 } = options
  const readers = new Set<RedisLike>()
  return {
    async publish(topic, message) {
      await redis.call('XADD', prefix + topic, 'MAXLEN', '~', maxLength, '*', 'm', message)
    },
    async subscribe(topic, group, concurrency, handle) {
      // A blocking read would hold up everything else on the shared connection.
      const reader = redis.duplicate()
      readers.add(reader)
      const stop = await readStream(
        { redis, reader, key: prefix + topic, group, takeover },
        concurrency,
        handle,
      )
      return async () => {
        await stop()
        reader.disconnect()
        readers.delete(reader)
      }
    },
    async ready() {
      return (await Promise.race([redis.call('PING'), sleep(PING_TIMEOUT)])) === 'PONG'
    },
    async close() {
      for (const reader of readers) reader.disconnect()
      redis.disconnect()
    },
  }
}

interface Stream {
  redis: RedisLike
  reader: RedisLike
  key: string
  group: string
  takeover: number
}
type Entry = [id: string, fields: string[]]

async function readStream(
  { redis, reader, key, group, takeover }: Stream,
  concurrency: number,
  handle: MessageHandler,
): Promise<Stop> {
  const me = crypto.randomUUID()
  const running = new Map<string, Promise<void>>()
  let isOpen = true
  let lastRescue = 0

  const start = (id: string, message: string, deliveries: number) => {
    const job = handle(message, deliveries)
      .then(() => redis.call('XACK', key, group, id))
      .catch(() => {}) // not acknowledged, so it comes back after `takeover`
      .finally(() => running.delete(id))
    running.set(id, job)
  }

  const readNew = async (count: number) => {
    // Redis refuses a fraction, and 0 would wait forever.
    const block = Math.max(1, Math.min(MAX_BLOCK, Math.floor(takeover / 2)))
    const args = ['GROUP', group, me, 'COUNT', count, 'BLOCK', block, 'STREAMS', key, '>']
    const reply: [string, Entry[]][] | null = await reader.call('XREADGROUP', ...args)
    for (const [id, fields] of reply?.[0]?.[1] ?? []) start(id, fields[1]!, 1)
  }

  /** Takes over work from processes that went silent. */
  const rescue = async (count: number) => {
    lastRescue = Date.now()
    const args = [key, group, 'IDLE', takeover, '-', '+', count]
    const stuck: [string, string, number, number][] = await redis.call('XPENDING', ...args)
    for (const [id, , , deliveries] of stuck) {
      if (running.has(id)) continue
      const [entry]: (Entry | null)[] = await redis.call('XCLAIM', key, group, me, takeover, id)
      if (entry) start(id, entry[1][1]!, Number(deliveries) + 1)
    }
  }

  const readOnce = async () => {
    const room = concurrency - running.size
    if (room <= 0) return Promise.race(running.values())
    if (Date.now() - lastRescue > takeover / 2) return rescue(room)
    return readNew(room)
  }

  const loop = async () => {
    while (isOpen) {
      try {
        await readOnce()
      } catch (error) {
        if (!isOpen) break
        // Redis was emptied, so the group has to be made again.
        if (String(error).includes('NOGROUP')) await createGroup(redis, key, group).catch(() => {})
        await sleep(RECONNECT_DELAY)
      }
    }
  }

  await createGroup(redis, key, group)
  // Claiming our own work again tells the group that it is still alive.
  const heartbeat = setInterval(() => {
    if (!running.size) return
    redis.call('XCLAIM', key, group, me, 0, ...running.keys(), 'JUSTID').catch(() => {})
  }, takeover / 3)
  const loopDone = loop()

  return async () => {
    isOpen = false
    await loopDone
    await Promise.all(running.values())
    clearInterval(heartbeat)
  }
}

/** Starts at the beginning, so events sent before the first deploy are not missed. */
async function createGroup(redis: RedisLike, key: string, group: string) {
  try {
    await redis.call('XGROUP', 'CREATE', key, group, '0', 'MKSTREAM')
  } catch (error) {
    if (!String(error).includes('BUSYGROUP')) throw error
  }
}
