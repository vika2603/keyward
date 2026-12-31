// @vitest-environment happy-dom
import { render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import "../test-support"
import { GeneratorView } from "./generator-view"

describe("generator view", () => {
  it("takes the focus to its title as it opens", async () => {
    render(<GeneratorView onBack={() => {}} onHistory={() => {}} />)

    const title = await screen.findByRole("heading", { name: "Generator" })
    await waitFor(() => expect(document.activeElement).toBe(title))
  })
})
