import { type Ref, useRef } from "react"
import { notify } from "@/components/keyward/notify"
import { t } from "@/lib/i18n"

/** Both settings importers clear the picker so choosing the same file again fires a change. */
export function JsonFileInput<T>(props: {
  ref: Ref<HTMLInputElement>
  parse: (data: unknown) => T | null
  onSelect: (fileName: string, data: T) => void
}) {
  const latestRead = useRef(0)

  async function choose(input: HTMLInputElement) {
    const read = ++latestRead.current
    const file = input.files?.[0]
    input.value = ""
    if (!file) return
    const data = await file
      .text()
      .then((text) => props.parse(JSON.parse(text)))
      .catch(() => null)
    if (read !== latestRead.current) return
    if (!data) return notify(t("options.keys.import.failed"), "error")
    props.onSelect(file.name, data)
  }

  return (
    <input
      ref={props.ref}
      hidden
      type="file"
      accept="application/json,.json"
      onChange={(event) => void choose(event.currentTarget)}
    />
  )
}
