import type { Handlers } from "@/lib/messaging"
import { parentArg } from "@/lib/trace-method"
import type { BackgroundApi } from "../api"
import type { Providers } from "../providers"
import { namedVaultWith, noNotes } from "./capabilities"
import { popupOnly } from "./senders"
import { noteInput, optionalText, requireText } from "./validation"

export function popupNoteHandlers(providers: Providers) {
  return {
    "popup.note": popupOnly(({ vaultId, noteId }, sender) => {
      const vault = namedVaultWith(providers, vaultId, "note", noNotes)
      return vault.provider.note(
        vault.vaultId,
        requireText(noteId, "noteId"),
        ...parentArg(sender.activityId),
      )
    }),
    "popup.editableNote": popupOnly(({ vaultId, noteId }, sender) => {
      const vault = namedVaultWith(providers, vaultId, "editableNote", noNotes)
      return vault.provider.editableNote(
        vault.vaultId,
        requireText(noteId, "noteId"),
        ...parentArg(sender.activityId),
      )
    }),
    "popup.noteTargets": popupOnly(() => providers.noteTargets()),
    "popup.saveNote": popupOnly.ack(
      async ({ vaultId, note, attempt }, sender) => {
        const vault = namedVaultWith(providers, vaultId, "saveNote", noNotes)
        await vault.provider.saveNote(
          vault.vaultId,
          noteInput(note),
          optionalText(attempt, "attempt") ?? undefined,
          ...parentArg(sender.activityId),
        )
      },
    ),
    "popup.editNote": popupOnly.ack(
      async ({ vaultId, noteId, note }, sender) => {
        const vault = namedVaultWith(providers, vaultId, "editNote", noNotes)
        await vault.provider.editNote(
          vault.vaultId,
          requireText(noteId, "noteId"),
          noteInput(note),
          sender.activityId,
        )
      },
    ),
    "popup.removeNote": popupOnly.ack(async ({ vaultId, noteId }, sender) => {
      const vault = namedVaultWith(providers, vaultId, "remove")
      await vault.provider.remove(
        vault.vaultId,
        requireText(noteId, "noteId"),
        ...parentArg(sender.activityId),
      )
    }),
  } satisfies Partial<Handlers<BackgroundApi>>
}
