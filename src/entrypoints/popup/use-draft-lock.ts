import { useEffect, useEffectEvent } from "react"
import { onVaultLock } from "@/lib/popup-session"

/** An add form may not yet have picked its destination when the user locks everything. */
export function useDraftLock(vaultId: string | null, close: () => void): void {
  const leave = useEffectEvent((locked: string) => {
    if (!vaultId || locked === vaultId) close()
  })
  useEffect(() => onVaultLock(leave), [])
}
