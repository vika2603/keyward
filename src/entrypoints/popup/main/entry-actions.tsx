import {
  CopyIcon,
  ExternalLinkIcon,
  FolderInputIcon,
  InfoIcon,
  KeyRoundIcon,
  LayersIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  StarIcon,
  StarOffIcon,
  TimerIcon,
  Trash2Icon,
  UserIcon,
} from "lucide-react"
import { createContext, useContext } from "react"
import { callBackground } from "@/background/api"
import { errorCodeOf, isUnsupportedRequest } from "@/components/keyward/errors"
import { notify, notifyError } from "@/components/keyward/notify"
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { useAction } from "@/hooks/use-action"
import { useBackgroundQuery } from "@/hooks/use-background-query"
import { t } from "@/lib/i18n"
import type { View } from "../views"
import { copyLoginField, copyNoteText } from "./item-rows"
import {
  type DestinationActions,
  destinations,
  type Picker,
} from "./list-destinations"
import { type Entry, type EntryRow, entryOf } from "./use-row-selection"

export const OpenPasswordsContext = createContext<
  (site?: string) => Promise<void>
>(async (site) => {
  await callBackground("apple.openPasswordsApp", { site })
})

export function EntryActions({
  row,
  selected,
  folders,
  onNavigate,
  onChanged,
  askDelete,
  pick,
}: {
  row: EntryRow
  selected: Entry[]
  folders: DestinationActions
  onNavigate?: (view: View) => void
  onChanged?: () => void
  askDelete: () => void
  pick: (picker: Picker) => void
}) {
  const { run } = useAction()
  const { vault } = row
  const { vaultId, itemId, grouping } = entryOf(row)
  const pinHost = row.type === "login" && row.login.pinnedFor
  const { favorite } = row.type === "login" ? row.login : row.note
  const openPasswords = useContext(OpenPasswordsContext)
  const apple = vault.kind === "apple" && row.type === "login"
  const editable = !apple && !grouping?.collectionReadOnly
  // Site matches have no library data. Fetch only this account's destinations on right-click.
  const { data: groups } = useBackgroundQuery(
    "popup.groups",
    { vaultId },
    {
      enabled: !apple && !vault.groups,
      onError: (error) => {
        if (!isUnsupportedRequest(error)) notifyError(error)
      },
    },
  )
  const batch =
    selected.length > 1 &&
    selected.some((item) => item.vaultId === vaultId && item.itemId === itemId)
  const choices = apple
    ? []
    : destinations(
        row,
        folders,
        vault.groups ?? groups,
        batch ? selected : undefined,
      )
  if (batch) {
    const move = choices.find((choice) => choice.kind === "folder")
    return (
      <>
        {move && (
          <DropdownMenuItem onClick={() => pick(move)}>
            <FolderInputIcon />
            {move.title}
          </DropdownMenuItem>
        )}
        {selected.some((item) => !item.favorite) && (
          <DropdownMenuItem
            onClick={() => void folders.setFavorites(selected, true)}
          >
            <StarIcon />
            {t("popup.detail.favorite")}
          </DropdownMenuItem>
        )}
        {selected.some((item) => item.favorite) && (
          <DropdownMenuItem
            onClick={() => void folders.setFavorites(selected, false)}
          >
            <StarOffIcon />
            {t("popup.detail.unfavorite")}
          </DropdownMenuItem>
        )}
      </>
    )
  }
  const detail = () =>
    onNavigate?.(
      row.type === "login"
        ? { name: "detail", vault, login: row.login }
        : { name: "note", vault, note: row.note },
    )
  function copy(what: "username" | "password" | "code" | "note") {
    void run(async () => {
      try {
        if (row.type === "login" && what !== "note")
          await copyLoginField(vaultId, row.login, what)
        else if (!(await copyNoteText(vaultId, itemId))) return
        notify(t("popup.copied"), "success")
      } catch (error) {
        if (errorCodeOf(error) !== "bitwarden.reprompt" || !onNavigate)
          throw error
        detail()
      }
    })
  }
  return (
    <>
      {row.type === "login" ? (
        <>
          {row.login.username && (
            <DropdownMenuItem onClick={() => copy("username")}>
              <UserIcon />
              {t("popup.copyUsername")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => copy("password")}>
            <KeyRoundIcon />
            {t("popup.copyPassword")}
          </DropdownMenuItem>
          {row.login.hasCode && (
            <DropdownMenuItem onClick={() => copy("code")}>
              <TimerIcon />
              {t("popup.copyCode")}
            </DropdownMenuItem>
          )}
        </>
      ) : (
        !row.note.recordKind && (
          <DropdownMenuItem onClick={() => copy("note")}>
            <CopyIcon />
            {t("popup.note.copy")}
          </DropdownMenuItem>
        )
      )}
      <DropdownMenuSeparator />
      {onNavigate && (
        <DropdownMenuItem onClick={detail}>
          <InfoIcon />
          {t("popup.main.viewDetails")}
        </DropdownMenuItem>
      )}
      {apple && (
        <>
          {onNavigate && row.login.canUpdatePassword && (
            <DropdownMenuItem
              onClick={() =>
                onNavigate({ name: "editCredentials", vault, login: row.login })
              }
            >
              <PencilIcon />
              {t("popup.detail.edit")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onClick={() => void run(() => openPasswords(row.login.host))}
          >
            <ExternalLinkIcon />
            {t("popup.detail.openInPasswordsApp")}
          </DropdownMenuItem>
        </>
      )}
      {editable && onNavigate && (
        <DropdownMenuItem
          onClick={() =>
            onNavigate(
              row.type === "login"
                ? { name: "edit", vault, login: row.login }
                : { name: "editNote", vault, note: row.note },
            )
          }
        >
          <PencilIcon />
          {t("popup.detail.edit")}
        </DropdownMenuItem>
      )}
      {pinHost && row.type === "login" && (
        <DropdownMenuItem
          onClick={() =>
            void run(() =>
              callBackground("popup.pin", {
                vaultId,
                loginId: itemId,
                host: pinHost,
                pinned: !row.login.pinned,
              }),
            )
          }
        >
          {row.login.pinned ? <PinOffIcon /> : <PinIcon />}
          {t(row.login.pinned ? "popup.main.unpin" : "popup.main.pin")}
        </DropdownMenuItem>
      )}
      {!apple && (
        <DropdownMenuItem
          onClick={() =>
            void run(async () => {
              await callBackground("popup.setFavorite", {
                vaultId,
                itemId,
                favorite: !favorite,
              })
              onChanged?.()
            })
          }
        >
          {favorite ? <StarOffIcon /> : <StarIcon />}
          {t(favorite ? "popup.detail.unfavorite" : "popup.detail.favorite")}
        </DropdownMenuItem>
      )}
      {choices.map((picker) => (
        <DropdownMenuItem key={picker.title} onClick={() => pick(picker)}>
          {picker.kind === "folder" ? <FolderInputIcon /> : <LayersIcon />}
          {picker.title}
        </DropdownMenuItem>
      ))}
      {editable && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={askDelete}>
            <Trash2Icon />
            {t("popup.detail.moveToTrash")}
          </DropdownMenuItem>
        </>
      )}
    </>
  )
}
