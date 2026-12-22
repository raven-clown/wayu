interface Node<T> {
  text: Map<string, Node<T>>
  param: Node<T> | null
  wildcard: T | null
  value: T | null
}

type Accepts<T> = (value: T) => boolean
const any = () => true

const createNode = <T>(): Node<T> => ({ text: new Map(), param: null, wildcard: null, value: null })

/** Exact text wins over `:param`, which wins over `*`. The order of routes never matters. */
export class Router<T> {
  readonly #exact = new Map<string, T>()
  readonly #root = createNode<T>()

  /** Returns the value for a path, creating it when needed. */
  add(path: string, create: () => T): T {
    if (/[:*]/.test(path)) return this.#addPattern(path, create)
    const value = this.#exact.get(path) ?? create()
    this.#exact.set(path, value)
    return value
  }

  /** Fills `params` with the raw values, in order. Skips values that `accepts` turns down. */
  find(path: string, params: string[], accepts: Accepts<T> = any): T | null {
    const exact = this.#exact.get(path)
    if (exact && accepts(exact)) return exact
    return walk(this.#root, path, 1, params, accepts)
  }

  #addPattern(path: string, create: () => T): T {
    const parts = path.slice(1).split('/')
    let node = this.#root
    for (const [i, part] of parts.entries()) {
      if (part === '*') {
        if (i < parts.length - 1) throw new Error(`${path}: "*" must come last`)
        node.wildcard ??= create()
        return node.wildcard
      }
      node = part.startsWith(':') ? paramNode(node, part, path) : textNode(node, part, path)
    }
    node.value ??= create()
    return node.value
  }
}

function paramNode<T>(node: Node<T>, part: string, path: string): Node<T> {
  if (part === ':') throw new Error(`${path}: ":" needs a name`)
  node.param ??= createNode()
  return node.param
}

function textNode<T>(node: Node<T>, part: string, path: string): Node<T> {
  if (/[:*]/.test(part)) throw new Error(`${path}: ":" and "*" must start a path segment`)
  const next = node.text.get(part) ?? createNode<T>()
  node.text.set(part, next)
  return next
}

// Tries the best match first and steps back when it leads nowhere.
function walk<T>(
  node: Node<T>,
  path: string,
  start: number,
  params: string[],
  accepts: Accepts<T>,
): T | null {
  const slash = path.indexOf('/', start)
  const isLast = slash < 0
  const part = isLast ? path.slice(start) : path.slice(start, slash)
  const depth = params.length
  const follow = (next: Node<T>) => {
    if (!isLast) return walk(next, path, slash + 1, params, accepts)
    return next.value && accepts(next.value) ? next.value : null
  }

  const text = node.text.get(part)
  if (text) {
    const found = follow(text)
    if (found) return found
    params.length = depth
  }
  if (node.param && part) {
    params.push(part)
    const found = follow(node.param)
    if (found) return found
    params.length = depth
  }
  if (node.wildcard && start <= path.length && accepts(node.wildcard)) {
    params.push(path.slice(start))
    return node.wildcard
  }
  return null
}
