import { useEffect, useState } from "react"
import { notifyError } from "@/components/keyward/notify"

export function useSavedValue<T>(item: {
  getValue(): Promise<T>
  watch(callback: (value: T) => void): () => void
}) {
  const [current, setValue] = useState<T | null>(null)
  useEffect(() => {
    let pending = true
    const stop = item.watch((value) => {
      pending = false
      setValue(value)
    })
    void item.getValue().then((value) => {
      if (pending) setValue(value)
    }, notifyError)
    return () => {
      pending = false
      stop()
    }
  }, [item])
  return current
}
