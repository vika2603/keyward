import { callBackground } from "@/background/api"
import { notify } from "@/components/keyward/notify"
import { useAction } from "@/hooks/use-action"
import { t } from "@/lib/i18n"

/**
 * Restores an item from the trash or deletes it for good, says so, and calls `onDone`. A failure
 * shows as a toast, and the action returns false.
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
  const ids = { vaultId, itemId }
  const restore = () =>
    run(async () => {
      await callBackground("popup.restoreItem", ids)
      notify(t("popup.trash.restored", { name }), "success")
      onDone()
    })
  const purge = () =>
    run(async () => {
      await callBackground("popup.purgeItem", ids)
      notify(t("popup.trash.purged", { name }), "success")
      onDone()
    })
  return { busy, restore, purge }
}
