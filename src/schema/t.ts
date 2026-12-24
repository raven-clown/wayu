import {
  defineSchema,
  isRecord,
  issue,
  type JsonSchema,
  MAX_ISSUES,
  objectSchema,
  runChild,
  type Schema,
  toSchema,
  type Validation,
  validation,
} from './schema.ts'
import type { In, Out, SchemaLike, Shape, ShapeIn, ShapeOut } from './standard.ts'

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
const FORMATS = {
  email: /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/,
  uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  'date-time': /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/,
  date: /^\d{4}-\d\d-\d\d$/,
} as const
// Each digit can match in one place only, so a long wrong value is refused in one pass.
const NUMERIC = /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i

export interface StringOptions {
  min?: number
  max?: number
  pattern?: RegExp
  format?: keyof typeof FORMATS
}
export interface Range {
  min?: number
  max?: number
}
type Literal = string | number | boolean | null

function string(options: StringOptions = {}): Schema<string> {
  const { min = 0, max = Infinity, format } = options
  // "g" and "y" keep state between calls, so validate with a copy without them.
  const pattern =
    options.pattern &&
    new RegExp(options.pattern.source, options.pattern.flags.replace(/[gy]/g, ''))
  const json: JsonSchema = {
    type: 'string',
    ...(min && { minLength: min }),
    ...(max !== Infinity && { maxLength: max }),
    // JSON Schema has no flags. With "i" or "s" the pattern would refuse what we accept.
    ...(pattern && /^d?u?$/.test(pattern.flags) && { pattern: pattern.source }),
    ...(format && { format }),
  }
  return defineSchema(json, (value, v) => {
    if (typeof value !== 'string') return issue(v, 'must be a string')
    if (value.length < min) return issue(v, `must be at least ${min} characters`)
    if (value.length > max) return issue(v, `must be at most ${max} characters`)
    if (format && !matchesFormat(format, value)) return issue(v, `must be a valid ${format}`)
    if (pattern && !pattern.test(value)) return issue(v, 'has the wrong format')
    return value
  })
}

function matchesFormat(format: keyof typeof FORMATS, value: string): boolean {
  if (!FORMATS[format].test(value)) return false
  if (format !== 'date' && format !== 'date-time') return true
  const year = Number(value.slice(0, 4))
  const month = Number(value.slice(5, 7))
  const day = Number(value.slice(8, 10))
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const lastDay = month === 2 && leap ? 29 : DAYS_IN_MONTH[month - 1]
  if (!lastDay || day < 1 || day > lastDay) return false
  return format === 'date' || validTime(value)
}

function validTime(value: string): boolean {
  const hour = Number(value.slice(11, 13))
  const minute = Number(value.slice(14, 16))
  const second = Number(value.slice(17, 19))
  if (hour > 23 || minute > 59 || second > 60) return false
  let offset = 0
  if (!value.endsWith('Z')) {
    const hours = Number(value.slice(-5, -3))
    const minutes = Number(value.slice(-2))
    if (hours > 23 || minutes > 59) return false
    offset = (hours * 60 + minutes) * (value.at(-6) === '-' ? -1 : 1)
  }
  // A leap second falls in the last minute of the UTC day.
  return second < 60 || (hour * 60 + minute - offset + 1) % 1440 === 0
}

function number(options: Range = {}): Schema<number> {
  return numeric('number', 'must be a number', Number.isFinite, options)
}

function int(options: Range = {}): Schema<number> {
  return numeric('integer', 'must be an integer', Number.isSafeInteger, options)
}

function numeric(
  type: string,
  message: string,
  isValid: (value: unknown) => boolean,
  { min = -Infinity, max = Infinity }: Range,
): Schema<number> {
  const json: JsonSchema = {
    type,
    ...(min !== -Infinity && { minimum: min }),
    ...(max !== Infinity && { maximum: max }),
  }
  return defineSchema(json, (value, v) => {
    const n = v.coerce && typeof value === 'string' && NUMERIC.test(value) ? Number(value) : value
    if (!isValid(n)) return issue(v, message)
    if ((n as number) < min) return issue(v, `must be at least ${min}`)
    if ((n as number) > max) return issue(v, `must be at most ${max}`)
    return n as number
  })
}

function boolean(): Schema<boolean> {
  return defineSchema({ type: 'boolean' }, (value, v) => {
    if (typeof value === 'boolean') return value
    if (v.coerce && (value === 'true' || value === '1')) return true
    if (v.coerce && (value === 'false' || value === '0')) return false
    return issue(v, 'must be true or false')
  })
}

/** One of the given values: `t.oneOf('draft', 'paid')`. */
function oneOf<const V extends readonly [Literal, ...Literal[]]>(...values: V): Schema<V[number]> {
  const message = `must be one of: ${values.map(String).join(', ')}`
  return defineSchema({ enum: [...values] }, (value, v) => {
    const match = values.find((x) => x === value || (v.coerce && String(x) === value))
    return match === undefined ? issue(v, message) : match
  })
}

function array<S extends SchemaLike>(
  item: S,
  { min = 0, max = Infinity }: Range = {},
): Schema<In<S>[], Out<S>[]> {
  const inner = toSchema(item)
  const json: JsonSchema = {
    type: 'array',
    items: inner.json,
    ...(min && { minItems: min }),
    ...(max !== Infinity && { maxItems: max }),
  }
  return defineSchema(json, (value, v) => {
    // `?tag=a` means the same as a list with one item.
    const list = v.coerce && value !== undefined && !Array.isArray(value) ? [value] : value
    if (!Array.isArray(list)) return issue(v, 'must be a list')
    if (list.length < min) return issue(v, `must have at least ${min} items`)
    if (list.length > max) return issue(v, `must have at most ${max} items`)
    const out: any[] = []
    for (let i = 0; i < list.length && v.issues.length < MAX_ISSUES; i++) {
      out.push(runChild(inner, list[i], v, i))
    }
    return out
  })
}

/** Keys that are not declared are dropped, on the way in and on the way out. */
function object<const S extends Shape>(shape: S): Schema<ShapeIn<S>, ShapeOut<S>> {
  return objectSchema(shape) as any
}

function record<S extends SchemaLike>(
  value: S,
): Schema<Record<string, In<S>>, Record<string, Out<S>>> {
  const inner = toSchema(value)
  return defineSchema({ type: 'object', additionalProperties: inner.json }, (input, v) => {
    if (!isRecord(input)) return issue(v, 'must be an object')
    const out: Record<string, any> = {}
    for (const key of Object.keys(input)) {
      if (v.issues.length >= MAX_ISSUES) break
      // Setting this key would change the object itself.
      if (key === '__proto__') v.issues.push({ path: [key], message: 'is not allowed' })
      else out[key] = runChild(inner, input[key], v, key)
    }
    return out
  })
}

function union<const S extends readonly [SchemaLike, SchemaLike, ...SchemaLike[]]>(
  ...options: S
): Schema<In<S[number]>, Out<S[number]>> {
  const inner = options.map(toSchema)
  const run = (value: unknown, v: Validation) => {
    for (const schema of inner) {
      const attempt = validation(v.coerce)
      const out = schema.run(value, attempt)
      if (!attempt.issues.length) return out as any
    }
    return issue(v, 'does not match any allowed type')
  }
  const json = { anyOf: inner.map((s) => s.json) }
  return defineSchema(
    json,
    run,
    inner.some((s) => s.optional),
  )
}

function nullable<S extends SchemaLike>(schema: S): Schema<In<S> | null, Out<S> | null> {
  const inner = toSchema(schema)
  const json = { anyOf: [inner.json, { type: 'null' }] }
  return defineSchema(
    json,
    (value, v) => (value === null ? null : (inner.run(value, v) as any)),
    inner.optional,
  )
}

/** `t.optional(t.int(), 1)` fills in 1 when the value is missing. */
function optional<S extends SchemaLike, D extends Out<S>>(
  schema: S,
  fallback: D,
): Schema<In<S> | undefined, Out<S>>
function optional<S extends SchemaLike>(schema: S): Schema<In<S> | undefined, Out<S> | undefined>
function optional(schema: SchemaLike, fallback?: unknown): Schema<any, any> {
  const inner = toSchema(schema)
  const json = fallback === undefined ? inner.json : { ...inner.json, default: fallback }
  // Copied, so one request cannot change the default of the next.
  const getFallback = isObject(fallback) ? () => structuredClone(fallback) : () => fallback
  return defineSchema(
    json,
    (input, v) => (input === undefined ? getFallback() : inner.run(input, v)),
    true,
  )
}

const isObject = (value: unknown) => typeof value === 'object' && value !== null

// Optional, because a missing key is "unknown" too. The types say the same.
const unknown = (): Schema<unknown> => defineSchema({}, (value) => value, true)

export const t = {
  string,
  number,
  int,
  boolean,
  oneOf,
  array,
  object,
  record,
  union,
  nullable,
  optional,
  unknown,
}
