// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { defaultUsernameOptions } from "@/lib/generator"
import { ForwardingOptions } from "./forwarding-options"

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string) =>
    type === "generator.forwarding"
      ? {
          keeper: "session",
          saved: {
            simplelogin: { apiKey: "key", domain: "", baseUrl: "" },
            addyio: { apiKey: "another-key", domain: "", baseUrl: "" },
          },
        }
      : null,
}))

afterEach(cleanup)

describe("forwarded alias options", () => {
  it("masks the next service's key and drops it while another account loads", async () => {
    const options = (
      service: "simplelogin" | "addyio",
      accountId = "first",
    ) => (
      <ForwardingOptions
        options={{
          ...defaultUsernameOptions,
          type: "forwarded",
          forwardingService: service,
          forwardingAccountId: accountId,
        }}
        generating={false}
        onChange={() => {}}
        onGenerate={() => {}}
        onUnlock={() => {}}
      />
    )
    const { rerender } = render(options("simplelogin"))
    fireEvent.click(
      await screen.findByRole("button", { name: "Show password" }),
    )
    expect(screen.getByDisplayValue("key")).toHaveProperty("type", "text")
    rerender(options("addyio"))
    expect(screen.getByDisplayValue("another-key")).toHaveProperty(
      "type",
      "password",
    )
    rerender(options("addyio", "second"))
    expect(screen.queryByDisplayValue("another-key")).toBeNull()
    expect(await screen.findByDisplayValue("another-key")).toHaveProperty(
      "type",
      "password",
    )
  })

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
