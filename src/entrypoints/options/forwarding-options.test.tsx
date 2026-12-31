// @vitest-environment happy-dom

import { cleanup, fireEvent, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { findButton, render } from "@/components/keyward/test-support"
import { forwardingItem } from "@/lib/forwarding-settings"
import { ServiceSettings } from "./forwarding-options"

afterEach(() => {
  cleanup()
  fakeBrowser.reset()
})

describe("forwarded alias options", () => {
  it("masks keys again and keeps each service separate when switching or reloading", async () => {
    const options = (service: "simplelogin" | "duckduckgo") => (
      <ServiceSettings key={service} service={service} />
    )
    await forwardingItem("simplelogin").setValue({
      apiKey: "first",
      domain: "",
      baseUrl: "",
    })
    const { rerender } = render(options("simplelogin"))
    fireEvent.click(await findButton("Show password"))
    expect(screen.getByDisplayValue("first")).toHaveProperty("type", "text")
    rerender(options("duckduckgo"))
    const input = await screen.findByLabelText("API key")
    expect(input).toHaveProperty("type", "password")
    expect(input).toHaveProperty("value", "")
    expect(screen.queryByRole("switch")).toBeNull()
    fireEvent.paste(input, {
      clipboardData: { getData: () => "Authorization: Bearer second " },
    })
    expect(input).toHaveProperty("value", "second")
    rerender(options("simplelogin"))
    expect(await screen.findByDisplayValue("first")).toHaveProperty(
      "type",
      "password",
    )
    rerender(options("duckduckgo"))
    expect(await screen.findByDisplayValue("second")).toHaveProperty(
      "type",
      "password",
    )
  })
})
