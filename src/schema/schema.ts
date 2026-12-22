import {
  type AnySchema,
  isSchema,
  type SchemaLike,
  type Shape,
  type StandardResult,
  type StandardSchema,
} from './standard.ts'

export type JsonSchema = { [key: string]: unknown }

export interface Issue {
  path: (string | number)[]
  message: string
}

/** Collects every problem of one value, instead of stopping at the first. */
export interface Validation {
  issues: Issue[]
  /** True for values that arrive as text: path, query and forms. */
  coerce: boolean
}

/** Enough to fix a mistake. More would make the answer far bigger than the request. */
export const MAX_ISSUES = 100

export type Validate<T> = (value: unknown, v: Validation) => T

export interface Schema<I = unknown, O = I> extends StandardSchema<I, O> {
  /** Returns a clean copy. Problems go to `v.issues`. */
  readonly run: Validate<O>
  readonly json: JsonSchema
  readonly optional: boolean
}

export const validation = (coerce = false): Validation => ({ issues: [], coerce })

/** Records a problem. Returns undefined so callers can `return issue(...)`. */
export function issue(v: Validation, message: string): any {
  v.issues.push({ path: [], message })
  return undefined
}

/** `address.zip is required; age must be an integer` */
export const describe = (issues: readonly Issue[], root: string) =>
  issues.map((i) => `${i.path.join('.') || root} ${i.message}`).join('; ')

export function defineSchema<I, O = I>(
  json: JsonSchema,
  run: Validate<O>,
  optional = false,
): Schema<I, O> {
  const validate = (value: unknown): StandardResult<O> => {
    const v = validation()
    const out = run(value, v)
    return v.issues.length ? { issues: v.issues } : { value: out }
  }
  return { run, json, optional, '~standard': { version: 1, vendor: 'wayu', validate } }
}

/** Validates a nested value and puts `key` in front of its problem paths. */
export function runChild(schema: Schema, value: unknown, v: Validation, key: string | number) {
  const before = v.issues.length
  const out = schema.run(value, v)
  for (let i = before; i < v.issues.length; i++) v.issues[i]!.path.unshift(key)
  return out
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Drops keys that are not declared. */
export function objectSchema(shape: Shape): Schema<Record<string, unknown>> {
  const fields = Object.entries(shape).map(([key, like]) => ({ key, schema: toSchema(like) }))
  // Names such as `constructor`. What every object has there does not count as sent.
  const inherited: any = Object.prototype
  const mayInherit = fields.some((f) => f.key in inherited)
  const required = fields.filter((f) => !f.schema.optional).map((f) => f.key)
  const json: JsonSchema = {
    type: 'object',
    properties: Object.fromEntries(fields.map((f) => [f.key, f.schema.json])),
    ...(required.length && { required }),
  }
  return defineSchema(json, (input, v) => {
    if (!isRecord(input)) return issue(v, 'must be an object')
    const out: Record<string, unknown> = {}
    for (const { key, schema } of fields) {
      let value = input[key]
      if (mayInherit && value === inherited[key]) value = undefined
      if (value === undefined && !schema.optional) {
        v.issues.push({ path: [key], message: 'is required' })
        continue
      }
      const clean = runChild(schema, value, v, key)
      if (clean !== undefined) out[key] = clean
    }
    return out
  })
}

const adapted = new WeakMap<object, Schema<any, any>>()

/** Accepts our schemas, plain shapes and any Standard Schema library. */
export function toSchema(like: SchemaLike): Schema<any, any> {
  if (isOurs(like)) return like
  let found = adapted.get(like)
  if (!found) {
    found = isSchema(like) ? adapt(like) : objectSchema(like as Shape)
    adapted.set(like, found)
  }
  return found
}

export const isOurs = (like: SchemaLike): like is Schema<any, any> =>
  isSchema(like) && 'run' in like && 'json' in like

/** Nobody waits for the result, so its failure must not become an unhandled rejection. */
const forget = (result: Promise<unknown>) => void result.catch(() => {})

function adapt(schema: AnySchema): Schema<any, any> {
  const { vendor, validate } = schema['~standard']
  const accepts = validate(undefined)
  if (accepts instanceof Promise) forget(accepts)
  const optional = !(accepts instanceof Promise) && !accepts.issues
  return defineSchema(
    jsonOf(schema),
    (value, v) => {
      const result = validate(value)
      if (result instanceof Promise) {
        forget(result)
        throw new TypeError(`${vendor}: async validation belongs in the handler`)
      }
      if (!result.issues) return result.value
      for (const { message, path = [] } of result.issues) {
        const keys = path.map((p) => (typeof p === 'object' ? p.key : p))
        v.issues.push({ message, path: keys as (string | number)[] })
      }
    },
    optional,
  )
}

/** Libraries without JSON Schema support show up as "any" in the docs. */
function jsonOf(schema: AnySchema): JsonSchema {
  const standard = schema['~standard'] as { jsonSchema?: { input(o: object): JsonSchema } }
  try {
    const { $schema: _, ...json } = standard.jsonSchema?.input({ target: 'draft-2020-12' }) ?? {}
    return json
  } catch {
    return {}
  }
}
