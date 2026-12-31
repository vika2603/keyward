import { useEffect, useState } from "react"
import { notifyError } from "@/components/keyward/notify"
import { useBackgroundQuery } from "@/hooks/use-background-query"
import type { VaultInfo } from "@/lib/providers/types"
import {
  canMoveTo,
  conflictOf,
  initialConflictOf,
  keepsFolders,
  type TransferConflict,
} from "./transfer-choice"

/** The target the user picked among `targets`, or the first one until they pick. */
export function useChosenTarget<Target extends { vault: VaultInfo }>(
  targets: readonly Target[],
) {
  const [targetVaultId, setTargetVaultId] = useState<string | null>(null)
  const selected =
    targets.find((candidate) => candidate.vault.id === targetVaultId) ??
    targets[0] ??
    null
  const [move, setMove] = useState(false)
  const [folderId, setFolderId] = useState<string | null>(null)
  useEffect(() => {
    if (!selected) return
    setMove(false)
    setFolderId(null)
  }, [selected])
  return {
    targets,
    selected,
    select: setTargetVaultId,
    move,
    setMove,
    folderId,
    setFolderId,
  }
}

/**
 * The vaults a login can go to and what the user chose for the one picked: what happens to its
 * existing login, a folder, moving the source and handing over its code. Picking another vault
 * starts these over.
 */
export function useTransferTarget(vaultId: string, loginId: string) {
  const { data, error } = useBackgroundQuery(
    "popup.transferTargets",
    { vaultId, loginId },
    { onError: notifyError },
  )
  const choice = useChosenTarget(data?.targets ?? [])
  const { selected } = choice
  const [chosenConflict, setConflict] = useState<TransferConflict>("update")
  const [importTotp, setImportTotp] = useState(true)

  useEffect(() => {
    if (!selected) return
    setConflict(initialConflictOf(selected))
    setImportTotp(selected.canImportTotp === true)
  }, [selected])

  const conflict = selected ? conflictOf(selected, chosenConflict) : "create"
  const requestsCodeSetup = selected?.canImportTotp === true && importTotp
  const canMove =
    selected !== null && !requestsCodeSetup && canMoveTo(selected, conflict)
  const showsFolders =
    selected !== null && keepsFolders(selected) && conflict === "create"
  return {
    loading: data === null && error === null,
    ...choice,
    /** The user's choice between updating the existing login and saving a copy. */
    chosenConflict,
    setConflict,
    /** What the transfer does, after what the target allows. */
    conflict,
    canMove,
    move: choice.move && canMove,
    importTotp: requestsCodeSetup,
    setImportTotp: (enabled: boolean) => {
      setImportTotp(enabled)
      if (enabled) choice.setMove(false)
    },
    showsFolders,
    folderId: showsFolders ? choice.folderId : null,
  }
}
