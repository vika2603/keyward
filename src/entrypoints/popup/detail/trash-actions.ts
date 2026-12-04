import { useState } from "react"
import { callBackground } from "@/background/api"
import { notify } from "@/components/keyward/notify"
import { useAction } from "@/hooks/use-action"
import { t } from "@/lib/i18n"

export type TrashAction = "restore" | "purge"

/**
 * Restores an item from the trash or deletes it for good, says so, and calls `onDone`. A failure
 * shows as a toast, and the action returns false. `running` names the action under way, whose
 * button shows it; the other button waits.
 */
export function useTrashActions({
  vaultId,
  itemId,
  name,
  onDone,
}: {
  vaultId: string
  itemId: string
  name: string
  onDone: () => void
}) {
  const { busy, run } = useAction()
  const [running, setRunning] = useState<TrashAction | null>(null)
  const ids = { vaultId, itemId }
  const runAs = (action: TrashAction, work: () => Promise<void>) =>
    run(async () => {
      setRunning(action)
      try {
        await work()
      } finally {
        setRunning(null)
      }
    })
  const restore = () =>
    runAs("restore", async () => {
      await callBackground("popup.restoreItem", ids)
      notify(t("popup.trash.restored", { name }), "success")
      onDone()
    })
  const purge = () =>
    runAs("purge", async () => {
      await callBackground("popup.purgeItem", ids)
      notify(t("popup.trash.purged", { name }), "success")
      onDone()
    })
  return { busy, running, restore, purge }
}
