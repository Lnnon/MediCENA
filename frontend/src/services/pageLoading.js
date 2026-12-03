// A page transition waits for pending reads, including reads shared with an
// already mounted dashboard. Background refreshes never open the popup.
export function createPageLoadingController({
  scheduleFrame = (callback) => window.requestAnimationFrame(callback),
  cancelFrame = (frame) => window.cancelAnimationFrame(frame),
} = {}) {
  const listeners = new Set()
  const requests = new Set()
  let requestId = 0
  let loading = false
  let idleFrame = null

  const notify = (value) => {
    if (loading === value) return
    loading = value
    listeners.forEach((listener) => listener())
  }
  const cancelIdle = () => {
    if (idleFrame !== null) cancelFrame(idleFrame)
    idleFrame = null
  }
  const settle = () => {
    cancelIdle()
    if (!loading || requests.size) return
    // Let response handlers commit their data and run any dependent effects.
    // This is a render boundary, not a fixed loading duration.
    idleFrame = scheduleFrame(() => {
      idleFrame = scheduleFrame(() => {
        idleFrame = null
        if (!requests.size) notify(false)
      })
    })
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => loading,
    begin() {
      notify(true)
      settle()
    },
    cancel() {
      cancelIdle()
      notify(false)
    },
    startRequest(config) {
      if (config.pageLoading === false || !['get', 'head'].includes(config.method?.toLowerCase() || 'get')) return config
      // Token refresh retries keep the same logical request pending.
      if (!requests.has(config._pageLoadingRequest)) {
        config._pageLoadingRequest = ++requestId
        requests.add(config._pageLoadingRequest)
      }
      if (loading) cancelIdle()
      return config
    },
    finishRequest(config) {
      if (requests.delete(config?._pageLoadingRequest)) settle()
    },
  }
}

export const pageLoading = createPageLoadingController()
