// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { PromptState } from "@/background/api"
import type { VaultInfo } from "@/lib/providers/types"
import { App } from "./App"

/** What the frame asks the background, and how the test answers. */
const overlay = vi.hoisted(() => ({
  requests: [] as [string, unknown][],
  answer: (_type: string, _payload: unknown): unknown => null,
}))

vi.mock("@/components/keyward/overlay-frame", () => ({
  callOverlay: async (type: string, payload: unknown) => {
    overlay.requests.push([type, payload])
    return overlay.answer(type, payload)
  },
  useClickGuard: () => () => true,
  useReportHeight: () => {},
}))

// The site icon reads the browser's favicon cache, which happy-dom does not have.
vi.mock("@/components/keyward/site-icon", () => ({ SiteIcon: () => null }))

const LOCKED_BITWARDEN: VaultInfo = {
  id: "bw",
  kind: "bitwarden",
  label: "user@example.com",
  status: "locked",
}

function showPrompt(state: Partial<PromptState>) {
  const full: PromptState = {
    mode: "save",
    username: "user@example.com",
    password: "secret",
    host: "example.com",
    targets: [],
    defaultTarget: null,
    lockedVaults: [],
    updateVault: null,
    ...state,
  }
  overlay.answer = (type) => (type === "prompt.state" ? full : null)
  render(<App />)
}

beforeEach(() => {
  overlay.requests = []
})
afterEach(cleanup)

describe("save prompt", () => {
  it("leaves the focus on the page when it asks for a locked vault's master password", async () => {
    showPrompt({ mode: "locked", lockedVaults: [LOCKED_BITWARDEN] })
    const master = await screen.findByLabelText("Master password")
    expect(document.activeElement).not.toBe(master)
  })
})
