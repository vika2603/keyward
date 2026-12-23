/** Chrome stops a service worker after 30 seconds without an event or an extension call. */
const CALL_INTERVAL_MS = 20_000

/**
 * Keeps the service worker running until `work` settles. Waiting for the user in a popup or for a
 * long download is no activity to Chrome, which would stop the worker in the middle of it.
 */
export async function keepWorkerRunning<T>(work: Promise<T>): Promise<T> {
  const timer = setInterval(
    () => void browser.runtime.getPlatformInfo().catch(() => {}),
    CALL_INTERVAL_MS,
  )
  try {
    return await work
  } finally {
    clearInterval(timer)
  }
}
