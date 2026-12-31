import * as Icons from "lucide-react"
import { createContext, useContext } from "react"
import { callBackground } from "@/background/api"
import { errorCodeOf, isUnsupportedRequest } from "@/components/keyward/errors"
import { notify, notifyError } from "@/components/keyward/notify"
import * as Menu from "@/components/ui/dropdown-menu"
import { useAction } from "@/hooks/use-action"
import { useBackgroundQuery } from "@/hooks/use-background-query"
import { t } from "@/lib/i18n"
import type { View } from "../views"
import { itemView } from "./item-list"
import { copyActions, copyLoginField, copyNoteText } from "./item-rows"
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

export function EntryActions(props: {
  row: EntryRow
  selected: Entry[]
  folders: DestinationActions
  onNavigate: (view: View) => void
  onChanged: () => void
  askDelete: () => void
  pick: (picker: Picker) => void
}) {
  const { row, selected } = props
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
        props.folders,
        vault.groups ?? groups,
        batch ? selected : undefined,
      )
  if (batch) {
    const move = choices.find((choice) => choice.kind === "folder")
    return (
      <>
        {move && (
          <Menu.Item onClick={() => props.pick(move)}>
            <Icons.FolderInput />
            {move.title}
          </Menu.Item>
        )}
        {selected.some((item) => !item.favorite) &&
          Menu.action(
            Icons.Star,
            t("popup.detail.favorite"),
            () => void props.folders.setFavorites(selected, true),
          )}
        {selected.some((item) => item.favorite) &&
          Menu.action(
            Icons.StarOff,
            t("popup.detail.unfavorite"),
            () => void props.folders.setFavorites(selected, false),
          )}
      </>
    )
  }
  const detail = () => props.onNavigate(itemView(row))
  function copy(what: "username" | "password" | "code" | "note") {
    void run(async () => {
      try {
        if (row.type === "login" && what !== "note")
          await copyLoginField(vaultId, row.login, what)
        else if (!(await copyNoteText(vaultId, itemId))) return
        notify(t("popup.copied"), "success")
      } catch (error) {
        if (errorCodeOf(error) !== "bitwarden.reprompt") throw error
        detail()
      }
    })
  }
  return (
    <>
      {row.type === "login"
        ? copyActions(row.login, ["username", "password", "code"]).map(
            ({ field, label, Icon }) => (
              <Menu.Item key={field} onClick={() => copy(field)}>
                <Icon />
                {t(label)}
              </Menu.Item>
            ),
          )
        : !row.note.recordKind &&
          Menu.action(Icons.Copy, t("popup.note.copy"), () => copy("note"))}
      <Menu.Separator />
      {Menu.action(Icons.Info, t("popup.main.viewDetails"), detail)}
      {apple && (
        <>
          {row.login.canUpdatePassword &&
            Menu.action(Icons.Pencil, t("popup.detail.edit"), () =>
              props.onNavigate({
                name: "editCredentials",
                vault,
                login: row.login,
              }),
            )}
          {Menu.action(
            Icons.ExternalLink,
            t("popup.detail.openInPasswordsApp"),
            () => void run(() => openPasswords(row.login.host)),
          )}
        </>
      )}
      {editable &&
        Menu.action(Icons.Pencil, t("popup.detail.edit"), () =>
          props.onNavigate(
            row.type === "login"
              ? { name: "edit", vault, login: row.login }
              : { name: "editNote", vault, note: row.note },
          ),
        )}
      {pinHost && row.type === "login" && (
        <Menu.Item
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
          {row.login.pinned ? <Icons.PinOff /> : <Icons.Pin />}
          {t(row.login.pinned ? "popup.main.unpin" : "popup.main.pin")}
        </Menu.Item>
      )}
      {!apple && (
        <Menu.Item
          onClick={() =>
            void run(async () => {
              await callBackground("popup.setFavorite", {
                vaultId,
                itemId,
                favorite: !favorite,
              })
              props.onChanged()
            })
          }
        >
          {favorite ? <Icons.StarOff /> : <Icons.Star />}
          {t(favorite ? "popup.detail.unfavorite" : "popup.detail.favorite")}
        </Menu.Item>
      )}
      {choices.map((picker) => (
        <Menu.Item key={picker.title} onClick={() => props.pick(picker)}>
          {picker.kind === "folder" ? <Icons.FolderInput /> : <Icons.Layers />}
          {picker.title}
        </Menu.Item>
      ))}
      {editable && (
        <>
          <Menu.Separator />
          {Menu.action(
            Icons.Trash2,
            t("popup.detail.moveToTrash"),
            props.askDelete,
            { variant: "destructive" },
          )}
        </>
      )}
    </>
  )
}
