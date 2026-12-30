import type { Handlers } from "@/lib/messaging"
import { parentArg } from "@/lib/trace-method"
import type { BackgroundApi } from "../api"
import type { Providers } from "../providers"
import { namedVaultWith, noNotes } from "./capabilities"
import { popupOnly } from "./request-context"
import { noteInput, optionalText, requireText } from "./validation"

export function popupNoteHandlers(providers: Providers) {
  return {
    "popup.note": {
      allow: popupOnly,
      handle: ({ vaultId, noteId }, sender) => {
        const vault = namedVaultWith(providers, vaultId, "note", noNotes)
        return vault.provider.note(
          vault.vaultId,
          requireText(noteId, "noteId"),
          ...parentArg(sender.activityId),
        )
      },
    },
    "popup.editableNote": {
      allow: popupOnly,
      handle: ({ vaultId, noteId }, sender) => {
        const vault = namedVaultWith(
          providers,
          vaultId,
          "editableNote",
          noNotes,
        )
        return vault.provider.editableNote(
          vault.vaultId,
          requireText(noteId, "noteId"),
          ...parentArg(sender.activityId),
        )
      },
    },
    "popup.noteTargets": {
      allow: popupOnly,
      handle: () => providers.noteTargets(),
    },
    "popup.saveNote": {
      allow: popupOnly,
      handle: async ({ vaultId, note, attempt }, sender) => {
        const vault = namedVaultWith(providers, vaultId, "saveNote", noNotes)
        await vault.provider.saveNote(
          vault.vaultId,
          noteInput(note),
          optionalText(attempt, "attempt") ?? undefined,
          ...parentArg(sender.activityId),
        )
        return null
      },
    },
    "popup.editNote": {
      allow: popupOnly,
      handle: async ({ vaultId, noteId, note }, sender) => {
        const vault = namedVaultWith(providers, vaultId, "editNote", noNotes)
        await vault.provider.editNote(
          vault.vaultId,
          requireText(noteId, "noteId"),
          noteInput(note),
          sender.activityId,
        )
        return null
      },
    },
    "popup.removeNote": {
      allow: popupOnly,
      handle: async ({ vaultId, noteId }, sender) => {
        const vault = namedVaultWith(providers, vaultId, "remove")
        await vault.provider.remove(
          vault.vaultId,
          requireText(noteId, "noteId"),
          ...parentArg(sender.activityId),
        )
        return null
      },
    },
  } satisfies Partial<Handlers<BackgroundApi>>
}
