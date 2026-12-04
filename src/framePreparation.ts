/** CPU-only steps share one yielded slot while it stays under this budget. */
export const CHEAP_STEP_BUDGET_MS = 4

/** Run one preparation step after a rendered frame, yielding between GPU jobs.
 * Steps marked cheap (CPU construction, never upload/compile/draw) continue in
 * the current slot while it is under budget instead of spending a frame each. */
function nextFrame(callback: FrameRequestCallback) {
  const id = requestAnimationFrame(callback)
  return () => cancelAnimationFrame(id)
}

export function createFramePreparation(clock: (callback: FrameRequestCallback) => () => void = nextFrame) {
  let cancelled = false
  let cancelFrame: (() => void) | undefined
  let task: ReturnType<typeof setTimeout> | undefined
  let rejectWait: ((error: Error) => void) | undefined
  let slotStartedAt: number | undefined
  const error = () => new Error('Destination preparation cancelled')
  return {
    async step<T>(work: () => T | Promise<T>, options: { cheap?: boolean } = {}): Promise<T> {
      if (cancelled) throw error()
      if (!options.cheap || slotStartedAt === undefined || performance.now() - slotStartedAt >= CHEAP_STEP_BUDGET_MS) {
        slotStartedAt = undefined
        await new Promise<void>((resolve, reject) => {
          rejectWait = reject
          cancelFrame = clock(() => {
            cancelFrame = undefined
            task = setTimeout(() => {
              task = undefined
              rejectWait = undefined
              slotStartedAt = performance.now()
              resolve()
            }, 0)
          })
        })
      }
      if (cancelled) throw error()
      // A GPU job ends its slot; only cheap work may follow it without a frame.
      if (!options.cheap) slotStartedAt = undefined
      const value = await work()
      if (cancelled) throw error()
      return value
    },
    cancel() {
      cancelled = true
      cancelFrame?.()
      if (task !== undefined) clearTimeout(task)
      cancelFrame = task = undefined
      rejectWait?.(error())
      rejectWait = undefined
    },
  }
}
