// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { defaultUsernameOptions } from "@/lib/generator"
import { ForwardingOptions } from "./forwarding-options"

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string) =>
    type === "generator.forwarding"
      ? {
          keeper: "session",
          saved: { simplelogin: { apiKey: "key", domain: "", baseUrl: "" } },
        }
      : null,
}))

afterEach(cleanup)

describe("forwarded alias options", () => {
  it("keeps Generate alias focusable and marked busy while an alias is asked for", async () => {
    render(
      <ForwardingOptions
        options={{ ...defaultUsernameOptions, type: "forwarded" }}
        generating
        onChange={() => {}}
        onGenerate={() => {}}
        onUnlock={() => {}}
      />,
    )

    const generate = await screen.findByRole("button", {
      name: "Generate alias",
    })
    expect(generate.getAttribute("aria-busy")).toBe("true")
    expect(generate.hasAttribute("disabled")).toBe(false)
  })
})
