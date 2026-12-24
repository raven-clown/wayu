import type { Problem } from '../http/errors.ts'

/** Thrown while reading a stream when the server fails part-way. */
export class StreamError extends Error {
  readonly problem: Problem

  constructor(problem: Problem) {
    super(problem.detail ?? problem.code)
    this.name = 'StreamError'
    this.problem = problem
  }
}

const CUT_SHORT: Problem = {
  type: 'about:blank',
  title: 'Network error',
  status: 0,
  code: 'network',
  detail: 'The stream ended early',
}

/** Reads server-sent events as values. */
export async function* readEvents(response: Response, signal: AbortSignal): AsyncGenerator<any> {
  const decoder = new TextDecoderStream() as ReadableWritablePair<string, any>
  const reader = response.body!.pipeThrough(decoder).getReader()
  // A call inside the process has no connection to cut, so end the stream here.
  const stop = () => void reader.cancel(signal.reason).catch(() => {})
  signal.addEventListener('abort', stop, { once: true })
  let buffer = ''
  try {
    while (true) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      if (done) throw new StreamError(CUT_SHORT)
      buffer += value
      const blocks = buffer.split('\n\n')
      // The last block may still be missing its end.
      buffer = blocks.pop()!
      for (const block of blocks) {
        const { event, data } = parseBlock(block)
        if (event === 'done') return
        if (event === 'error') throw new StreamError(JSON.parse(data!))
        if (data !== undefined) yield JSON.parse(data)
      }
    }
  } finally {
    signal.removeEventListener('abort', stop)
    await reader.cancel().catch(() => {})
  }
}

function parseBlock(block: string): { event?: string; data?: string } {
  const fields = block.split('\n').map((line) => {
    const colon = line.indexOf(': ')
    return [line.slice(0, colon), line.slice(colon + 2)]
  })
  return Object.fromEntries(fields)
}
