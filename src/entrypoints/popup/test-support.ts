import { screen } from "@testing-library/react"
import { beforeEach, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import * as api from "@/background/api"
import "@/components/keyward/test-support"
import { bitwardenAccount } from "@/lib/providers/test-support"

export const PERSONAL = bitwardenAccount("bw", "Personal")

type Method = Parameters<typeof api.callBackground>[0]
type Reply = Awaited<ReturnType<typeof api.callBackground>>
export const background = {
  answer: (_type: Method, _payload: unknown): Reply | Promise<Reply> => null,
  requests: [] as [Method, unknown][],
}

export const requested = (type: Method) =>
  background.requests.filter(([method]) => method === type)

export function holdAnswers() {
  const { promise, resolve } = Promise.withResolvers<null>()
  background.answer = () => promise
  return () => resolve(null)
}

export async function toastWith(text: string) {
  return (await screen.findByText(text)).closest('[data-slot="toast"]')
}

beforeEach(() => {
  fakeBrowser.reset()
  vi.spyOn(api, "callBackground").mockImplementation(async (type, payload) => {
    background.requests.push([type, payload])
    return background.answer(type, payload)
  })
  background.requests = []
  background.answer = () => null
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No favicons"))
})
