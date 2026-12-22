import {
  defineSchema,
  type JsonSchema,
  MAX_ISSUES,
  type Schema,
  toSchema,
  type Validation,
  validation,
} from '../schema/schema.ts'
import type { SchemaLike, Shape } from '../schema/standard.ts'
import type { Context } from './context.ts'
import { Fail } from './errors.ts'

type Place = 'params' | 'query' | 'body'

/** Turns bad input into a 422 that lists every problem. */
export function check(schema: Schema, value: unknown, place: Place, coerce: boolean): unknown {
  const v = validation(coerce)
  const out = schema.run(value, v)
  if (!v.issues.length) return out
  const first = v.issues.slice(0, MAX_ISSUES)
  const issues = first.map(({ path, message }) => ({ in: place, path: path.map(shorten), message }))
  throw new Fail('invalid_request', 422, `The ${place} did not pass validation`, { issues })
}

/** Every problem repeats its keys, so a huge key would make a huge answer. */
const shorten = (key: string | number) =>
  typeof key === 'string' && key.length > 100 ? `${key.slice(0, 100)}...` : key

// --- path -------------------------------------------------------------------

const text = defineSchema({ type: 'string' }, (value) => value)

export function paramReader(path: string, shape: Shape = {}, name = path) {
  const names = [...path.matchAll(/:([^/]+)|\*/g)].map((m) => m[1] ?? '*')
  if (new Set(names).size < names.length) throw new Error(`${name}: a path param is used twice`)
  for (const key of Object.keys(shape)) {
    if (!names.includes(key)) throw new Error(`${name}: ":${key}" is not in the path`)
  }
  if (!names.length) return null

  const schema = toSchema(Object.fromEntries(names.map((key) => [key, shape[key] ?? text])))
  return (values: readonly string[]) => {
    const raw: Record<string, string> = {}
    for (let i = 0; i < names.length; i++) raw[names[i]!] = decode(values[i]!, names[i]!)
    return check(schema, raw, 'params', true)
  }
}

function decode(raw: string, key: string): string {
  if (!raw.includes('%')) return raw
  try {
    return decodeURIComponent(raw)
  } catch {
    const issues = [{ in: 'params', path: [key], message: 'is not valid URL text' }]
    throw new Fail('invalid_request', 422, 'The path is not valid', { issues })
  }
}

// --- query ------------------------------------------------------------------

export function queryReader(shape: Shape) {
  const { properties } = toSchema(shape).json as { properties: Record<string, JsonSchema> }
  const lists = new Map<string, ListKind>()
  const fields: Record<string, Schema<any, any>> = {}
  for (const [key, like] of Object.entries(shape)) {
    const kind = listKind(properties[key]!)
    if (kind !== 'never') lists.set(key, kind)
    fields[key] = kind === 'maybe' ? textOrList(toSchema(like)) : toSchema(like)
  }
  const schema = toSchema(fields)
  return (search: string) => check(schema, parseQuery(search, lists), 'query', true)
}

/** `maybe`: a list or one value, or a library that cannot describe its schemas. */
type ListKind = 'always' | 'never' | 'maybe'
type Lists = ReadonlyMap<string, ListKind>

function listKind({ anyOf, oneOf, type, ...rest }: JsonSchema): ListKind {
  const options = (anyOf ?? oneOf) as JsonSchema[] | undefined
  if (options) {
    const kinds = new Set(options.filter((option) => option.type !== 'null').map(listKind))
    return kinds.size === 1 ? [...kinds][0]! : 'maybe'
  }
  if (type === 'array') return 'always'
  if (typeof type === 'string' || 'enum' in rest || 'const' in rest) return 'never'
  return 'maybe'
}

/** Tries the value as it came, then as a list, or the last one of several. */
function textOrList(schema: Schema<any, any>): Schema<any, any> {
  const read = (value: unknown, v: Validation) => {
    const asCame = validation(v.coerce)
    const out = schema.run(value, asCame)
    if (!asCame.issues.length || value === undefined) return pass(out, asCame, v)
    const other = validation(v.coerce)
    const again = schema.run(Array.isArray(value) ? value.at(-1) : [value], other)
    // A problem inside the list says more than "must be a list".
    const isBetter = !other.issues.length || other.issues.some(({ path }) => path.length)
    return isBetter ? pass(again, other, v) : pass(out, asCame, v)
  }
  return defineSchema(schema.json, read, schema.optional)
}

function pass(out: unknown, from: Validation, to: Validation) {
  to.issues.push(...from.issues)
  return out
}

type Pairs = Record<string, unknown>

function parseQuery(search: string, lists: Lists): Pairs {
  const out: Pairs = Object.create(null)
  if (!search) return out
  if (/[%+]/.test(search)) {
    for (const [key, value] of new URLSearchParams(search)) add(out, key, value, lists)
    return out
  }
  // Nothing to decode, so plain slicing is enough and several times faster.
  for (const pair of search.split('&')) {
    if (!pair) continue
    const eq = pair.indexOf('=')
    if (eq < 0) add(out, pair, '', lists)
    else add(out, pair.slice(0, eq), pair.slice(eq + 1), lists)
  }
  return out
}

/** A repeated key is a list where the schema asks for one. Otherwise the last one wins. */
function add(out: Pairs, key: string, value: unknown, lists: Lists) {
  const kind = lists.get(key)
  const before = out[key]
  if (!kind) out[key] = value
  else if (Array.isArray(before)) before.push(value)
  else if (before !== undefined) out[key] = [before, value]
  else out[key] = kind === 'always' ? [value] : value
}

// --- body -------------------------------------------------------------------

export function bodyReader(like: SchemaLike, limit: number) {
  const schema = toSchema(like)
  return async (c: Context) => {
    const { value, isForm } = await readBody(c, limit)
    return check(schema, value, 'body', isForm)
  }
}

const utf8 = new TextDecoder('utf-8', { fatal: true })
const FORMS = ['application/x-www-form-urlencoded', 'multipart/form-data']

async function readBody(c: Context, limit: number): Promise<{ value: unknown; isForm: boolean }> {
  const header = c.header('content-type') ?? ''
  const type = header.split(';', 1)[0]!.trim().toLowerCase()
  const isForm = FORMS.includes(type)
  const isJson = type === 'application/json' || type.endsWith('+json')

  const bytes = await c._source.bytes(limit)
  if (!bytes.length) return { value: undefined, isForm }
  // Browsers send other types across sites without asking first, so refuse them.
  if (!isJson && !isForm) {
    const detail = type ? `Cannot read a ${type} body` : 'Set the content-type header'
    throw new Fail('invalid_request', 415, detail)
  }
  try {
    const value = isForm ? await parseForm(bytes, header) : JSON.parse(utf8.decode(bytes))
    return { value, isForm }
  } catch {
    const detail = isForm ? 'The form could not be read' : 'The body is not valid JSON'
    throw new Fail('invalid_request', 400, detail)
  }
}

async function parseForm(bytes: Uint8Array, contentType: string): Promise<Pairs> {
  const headers = { 'content-type': contentType }
  const form = await new Response(bytes as BodyInit, { headers }).formData()
  const pairs = [...(form as unknown as Iterable<[string, unknown]>)]
  const lists: Lists = new Map(pairs.map(([key]) => [key, 'maybe']))
  const out: Pairs = Object.create(null)
  for (const [key, value] of pairs) add(out, key, value, lists)
  return out
}
