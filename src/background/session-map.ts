import { storage } from "wxt/utils/storage"
import { serialQueue } from "@/lib/serial-queue"

/** Stores one value per tab, with an independent queue for each stored map. */
export function sessionMap<Entry>(key: `session:${string}`) {
  const item = storage.defineItem<Record<string, Entry>>(key, { fallback: {} })
  const write = serialQueue()
  return {
    async get(tabId: number): Promise<Entry | undefined> {
      return (await item.getValue())[tabId]
    },
    async isEmpty(): Promise<boolean> {
      return Object.keys(await item.getValue()).length === 0
    },
    update(tabId: number, change: (previous: Entry | undefined) => Entry) {
      return write(async () => {
        const entries = await item.getValue()
        await item.setValue({ ...entries, [tabId]: change(entries[tabId]) })
      })
    },
    remove(tabId: number) {
      return write(async () => {
        const entries = await item.getValue()
        if (!(tabId in entries)) return
        const { [tabId]: _forgotten, ...rest } = entries
        await item.setValue(rest)
      })
    },
    clear() {
      return write(() => item.removeValue())
    },
  }
}
