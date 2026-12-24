/** An open port, the same on every runtime. */
export interface Listener {
  readonly port: number
  /** Asks clients to open their next connection elsewhere. */
  drain(): void
  /** Stops taking requests and finishes running ones. */
  close(): Promise<void>
  /** Cuts what is still open after `close`, where the runtime can. */
  cut(): unknown
}
