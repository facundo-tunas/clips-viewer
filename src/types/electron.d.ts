export {};

declare global {
  interface Window {
    /** Exposed by `electron/preload.ts`. */
    native: {
      invoke(command: string, args?: Record<string, unknown>): Promise<unknown>;
      listen(event: string, handler: (payload: unknown) => void): () => void;
    };
  }
}
