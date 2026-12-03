const cancelled = () => new DOMException('Reading cancelled.', 'AbortError')

// One worker per tab: keep repeated reads fast without overlapping large WASM jobs.
export function createOcrWorkerManager(createWorker, { idleMs = 45000 } = {}) {
  let worker, pending, idleTimer, leased = false
  let logger = () => {}
  let queue = Promise.resolve()
  const discard = async () => {
    clearTimeout(idleTimer)
    const previous = worker
    worker = undefined
    pending = undefined
    await previous?.terminate().catch(() => {})
  }
  const idle = () => {
    clearTimeout(idleTimer)
    idleTimer = setTimeout(() => { if (!leased) void discard() }, idleMs)
    idleTimer.unref?.()
  }
  const prepare = () => {
    if (!pending) {
      pending = Promise.resolve().then(() => createWorker((message) => logger(message))).then((created) => {
        worker = created
        if (!leased) idle()
        return created
      }).catch((error) => { pending = undefined; throw error })
    }
    return pending
  }
  const acquire = async (onProgress = () => {}, signal) => {
    const previous = queue
    let unlock
    queue = new Promise((resolve) => { unlock = resolve })
    await previous
    if (signal?.aborted) { unlock(); throw cancelled() }
    clearTimeout(idleTimer)
    leased = true
    logger = onProgress
    let released = false
    const release = async (invalid = false) => {
      if (released) return
      released = true
      try { if (invalid) await discard(); else idle() }
      finally { leased = false; logger = () => {}; unlock() }
    }
    try {
      const created = await prepare()
      if (signal?.aborted) { await release(); throw cancelled() }
      return { worker: created, release }
    } catch (error) { await release(true); throw error }
  }
  return { prepare, acquire }
}
