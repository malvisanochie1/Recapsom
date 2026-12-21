/** Resolves with the fallback when the work takes longer than the limit, so a slow network never freezes a screen. */
export function withTimeout<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([work, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);
}
