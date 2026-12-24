/** How long after the last change of a burst the burst counts as over. */
export const BURST_GAP_MS = 300

/**
 * Returns a function to call at each change of the vaults. The first change is published at once,
 * since a menu may wait to list the logins of a vault that was just opened; the changes that follow
 * it, as the sync after an unlock, are published together once they stop. `onSettled` runs once
 * after each burst, for what needs the vaults as the burst leaves them and for work that would
 * hold up the view the user waits for.
 */
export function announceChanges(
  publish: () => void,
  onSettled: () => void,
): () => void {
  let burst: ReturnType<typeof setTimeout> | undefined
  return () => {
    const isFirst = burst === undefined
    clearTimeout(burst)
    burst = setTimeout(() => {
      burst = undefined
      if (!isFirst) publish()
      onSettled()
    }, BURST_GAP_MS)
    if (isFirst) publish()
  }
}
