import { describe, type Schema, toSchema, validation } from '../schema/schema.ts'
import type { Out, SchemaLike } from '../schema/standard.ts'

export interface EventType<Name extends string = string, S extends SchemaLike = SchemaLike> {
  readonly name: Name
  readonly data: S
}

/** Declares an event once. Publishers and consumers share its type and its checks. */
export const event = <const Name extends string, const S extends SchemaLike>(
  name: Name,
  data: S,
): EventType<Name, S> => ({ name, data })

export interface EventInfo {
  /**
   * The same on every retry, so use it to skip work that is already done.
   * An event that another system sent without an id gets a new one each time it is delivered.
   */
  readonly id: string
  readonly name: string
  /** When it was published, or empty if the sender did not say. */
  readonly time: string
  /** 1 on the first try. */
  readonly attempt: number
  readonly traceparent: string
}

export interface ConsumerOptions {
  /** Needed only when one module listens to the same event twice. */
  readonly name?: string
  /** Extra tries before the event goes to the dead letters. Default: 5. */
  readonly retries?: number
  /** Wait before the first retry, in ms. Doubles each time, up to a minute. Default: 200. */
  readonly backoff?: number
  /** Events handled at the same time, per process. Default: 10. */
  readonly concurrency?: number
}

export interface Consumer {
  readonly event: EventType
  readonly options: ConsumerOptions
  readonly handler: (data: any, info: EventInfo) => unknown
}

type Handler<E extends EventType> = (data: Out<E['data']>, info: EventInfo) => unknown

/** Handles an event: `on(OrderPaid, async (order) => { ... })`. */
export function on<E extends EventType>(type: E, handler: Handler<E>): Consumer
export function on<E extends EventType>(
  type: E,
  options: ConsumerOptions,
  handler: Handler<E>,
): Consumer
export function on(type: EventType, a: any, b?: any): Consumer {
  const [options, handler] = b ? [a, b] : [{}, a]
  return { event: type, options, handler }
}

const schemas = new WeakMap<EventType, Schema>()

/** Returns clean data, or throws with every problem. */
export function checkEvent(type: EventType, data: unknown): unknown {
  const schema = schemas.get(type) ?? toSchema(type.data)
  schemas.set(type, schema)
  const v = validation()
  const out = schema.run(data, v)
  if (v.issues.length) {
    throw new TypeError(`Event "${type.name}" is not valid: ${describe(v.issues, 'data')}`)
  }
  return out
}
