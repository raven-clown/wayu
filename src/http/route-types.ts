import type { Maybe } from '../base/promise.ts'
import type { AnySchema, In, Out, SchemaLike, Shape, Simplify } from '../schema/standard.ts'
import type { Method } from './context.ts'
import type { ErrorMap } from './errors.ts'
import type {
  AnyMiddleware,
  BaseContext,
  CodeOf,
  CodesIn,
  FailFn,
  MergeAdds,
} from './middleware.ts'

export interface RouteOptions {
  /** Middleware for this route. Its values are typed in the handler. */
  readonly use?: readonly AnyMiddleware[]
  readonly params?: Shape
  readonly query?: Shape
  readonly body?: SchemaLike
  /** Checks the reply and drops undeclared fields, so nothing private leaks. */
  readonly returns?: SchemaLike
  /** Errors this route can give: `{ not_found: 404 }`. */
  readonly errors?: ErrorMap
  readonly summary?: string
  readonly description?: string
  readonly tags?: readonly string[]
  /** Marks the route as going away in the OpenAPI document. The route still works the same. */
  readonly deprecated?: boolean
}

export interface Route<
  M extends Method = Method,
  P extends string = string,
  Input = any,
  Output = any,
  Code extends string = string,
> {
  readonly kind: 'route'
  readonly method: M
  readonly path: P
  readonly options: RouteOptions
  readonly handler: (c: any) => unknown
  // Never set. It only carries types to the client.
  readonly _types?: { input: Input; output: Output; code: Code }
}
export type AnyRoute = Route<any, any, any, any, any>

/** Codes the framework itself can answer with, on any route. */
export type BuiltinCode = 'invalid_request' | 'too_large' | 'internal'

export type PathLike = `/${string}`

/** `/users/:id/files/*` gives `'id' | '*'`. */
export type PathParam<P extends string> = P extends `${infer Head}/${infer Tail}`
  ? ParamName<Head> | PathParam<Tail>
  : ParamName<P>
type ParamName<S extends string> = S extends `:${infer Name}` ? Name : S extends '*' ? '*' : never

type Option<O, K extends string> = O extends { readonly [X in K]: infer V } ? V : undefined
type UseOf<O> = O extends { use: infer U extends readonly AnyMiddleware[] } ? U : []

// Params without a schema stay strings.
type ParamsOut<P extends string, S> = {
  [K in PathParam<P>]: K extends keyof S ? (S[K] extends AnySchema ? Out<S[K]> : string) : string
}
type ParamsIn<P extends string, S> = {
  [K in PathParam<P>]: K extends keyof S ? (S[K] extends AnySchema ? In<S[K]> : string) : string
}

/** What the handler receives. */
export type RouteContext<P extends string, O, U extends readonly AnyMiddleware[]> = BaseContext & {
  params: ParamsOut<P, Option<O, 'params'>>
  query: O extends { query: infer Q } ? Out<Q> : undefined
  body: O extends { body: infer B } ? Out<B> : undefined
} & MergeAdds<U> &
  FailFn<CodesIn<Option<O, 'errors'>> | CodeOf<U[number]>>

/** What the client sends. */
type InputOf<P extends string, O> = Simplify<
  ([PathParam<P>] extends [never] ? {} : { params: ParamsIn<P, Option<O, 'params'>> }) &
    (O extends { query: infer Q } ? QueryInput<In<Q>> : {}) &
    (O extends { body: infer B } ? { body: In<B> } : {})
>
// With no required key, the whole query may be left out.
type QueryInput<Q> = {} extends Q ? { query?: Q } : { query: Q }

/** How a value looks after a trip through JSON. */
export type Json<T> = unknown extends T
  ? T
  : T extends string | number | boolean | null | undefined
    ? T
    : T extends { toJSON(): infer J }
      ? J
      : T extends bigint | symbol | ((...args: any[]) => any)
        ? never
        : T extends object
          ? { [K in keyof T]: Json<T[K]> }
          : never

/** What the client gets back. */
type OutputOf<O, R> = O extends { returns: infer S }
  ? R extends AsyncIterable<any>
    ? AsyncIterable<Out<S>>
    : Out<S>
  : R extends Response
    ? unknown
    : R extends AsyncIterable<infer E>
      ? AsyncIterable<Json<E>>
      : R extends void
        ? undefined
        : Json<R>

/** What the handler may return. */
type Returnable<O> = O extends { returns: infer S }
  ? In<S> | Response | AsyncIterable<In<S>>
  : unknown

// Turns a wrong param name into a message the editor can show.
type CheckParams<P extends string, O> = {
  params?: {
    [K in keyof Option<O, 'params'>]: K extends PathParam<P>
      ? unknown
      : `":${K & string}" is not in the path`
  }
}

export interface DefineRoute<M extends Method, Pre extends readonly AnyMiddleware[]> {
  <const P extends PathLike, R>(
    path: P,
    handler: (c: RouteContext<P, {}, Pre>) => Maybe<R>,
  ): Route<M, P, InputOf<P, {}>, OutputOf<{}, R>, CodeOf<Pre[number]>>

  <const P extends PathLike, const O extends RouteOptions, R extends Returnable<O>>(
    path: P,
    options: O & CheckParams<P, O>,
    handler: (c: RouteContext<P, O, [...Pre, ...UseOf<O>]>) => Maybe<R>,
  ): Route<
    M,
    P,
    InputOf<P, O>,
    OutputOf<O, R>,
    CodesIn<Option<O, 'errors'>> | CodeOf<[...Pre, ...UseOf<O>][number]>
  >
}
