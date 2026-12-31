import { Combobox } from "@base-ui/react/combobox"
import { CheckIcon, ChevronDownIcon } from "lucide-react"
import { menuPaths } from "@/components/keyward/folder-tree"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { t } from "@/lib/i18n"
import type { Folder } from "@/lib/providers/types"
import { FolderPath } from "./folder-path"

export function FolderPicker(props: {
  folders: readonly Folder[]
  value: string | null
  onChange: (folderId: string | null) => void
  label: string
  empty: string
}) {
  const { onChange } = props
  const choices = [
    { value: "", label: props.empty, depth: 0, displayName: props.empty },
    ...menuPaths(props.folders).map(({ id, name, depth, displayName }) => ({
      value: id,
      label: name,
      depth,
      displayName,
    })),
  ]
  const selected =
    choices.find((choice) => choice.value === (props.value ?? "")) ?? choices[0]
  if (props.folders.length > 8) {
    return (
      <Combobox.Root
        items={choices}
        value={selected}
        isItemEqualToValue={(a, b) => a.value === b.value}
        onValueChange={(choice) => {
          if (choice) onChange(choice.value || null)
        }}
      >
        <Combobox.Trigger
          type="button"
          aria-label={props.label}
          className="flex h-8 min-w-0 flex-1 items-center justify-between gap-2 rounded-lg border border-input pr-2 pl-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/20"
        >
          <FolderPath label={selected?.label ?? props.empty} />
          <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" />
        </Combobox.Trigger>
        <Combobox.Portal>
          <Combobox.Positioner sideOffset={4} className="z-50">
            <Combobox.Popup
              data-slot="select-content"
              className="flex max-h-(--available-height) w-(--anchor-width) flex-col gap-1 rounded-lg bg-popover p-1 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10"
            >
              <Combobox.Input
                render={<Input />}
                aria-label={t("popup.folders.search")}
                placeholder={t("popup.folders.search")}
              />
              <Combobox.Empty className="px-2 text-muted-foreground">
                {t("popup.main.noMatches")}
              </Combobox.Empty>
              <Combobox.List className="max-h-56 overflow-y-auto">
                {(choice: (typeof choices)[number]) => (
                  <Combobox.Item
                    key={choice.value}
                    value={choice}
                    className="flex items-center justify-between gap-2 rounded-md px-2 py-1 [overflow-wrap:anywhere] data-highlighted:bg-accent data-highlighted:text-accent-foreground"
                  >
                    {choice.label}
                    <Combobox.ItemIndicator className="shrink-0">
                      <CheckIcon className="size-4 text-brand-ink" />
                    </Combobox.ItemIndicator>
                  </Combobox.Item>
                )}
              </Combobox.List>
            </Combobox.Popup>
          </Combobox.Positioner>
        </Combobox.Portal>
      </Combobox.Root>
    )
  }
  return (
    <Select
      value={props.value ?? ""}
      onValueChange={(next) => onChange(next || null)}
      items={choices}
    >
      <SelectTrigger className="min-w-0 flex-1" aria-label={props.label}>
        <SelectValue>
          {selected && <FolderPath label={selected.label} />}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {choices.map((choice) => (
            <SelectItem
              key={choice.value}
              value={choice.value}
              aria-label={choice.label}
              title={choice.label}
              className="[&>span]:min-w-0"
            >
              <span
                className="min-w-0 whitespace-normal [overflow-wrap:anywhere]"
                style={{ paddingLeft: Math.min(choice.depth, 6) * 14 }}
              >
                {choice.displayName}
              </span>
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
