import type { Handlers } from "@/lib/messaging"
import type { BackgroundApi } from "../api"
import type { Providers } from "../providers"
import { noNotes, popupVault, textArg } from "./capabilities"
import { popupOnly } from "./senders"
import { noteInput, optionalText, requireText } from "./validation"

export function popupNoteHandlers(providers: Providers) {
  const { withResult, command } = popupVault(providers)
  const id = textArg("noteId")
  return {
    "popup.note": withResult((p) => p.note, id, noNotes),
    "popup.editableNote": withResult((p) => p.editableNote, id, noNotes),
    "popup.noteTargets": popupOnly(() => providers.noteTargets()),
    "popup.saveNote": command(
      (p) => p.saveNote,
      ({ note, attempt }) => [
        noteInput(note),
        optionalText(attempt, "attempt") ?? undefined,
      ],
      noNotes,
    ),
    "popup.editNote": command(
      (p) => p.editNote,
      ({ noteId, note }) => [requireText(noteId, "noteId"), noteInput(note)],
      noNotes,
    ),
    "popup.removeNote": command((p) => p.remove, id),
  } satisfies Partial<Handlers<BackgroundApi>>
}
