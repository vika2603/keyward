import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { AppleProvider } from "@/lib/providers/apple/apple-provider"
import { formatOmniboxDescription, watchOmnibox } from "./omnibox"
import { Providers } from "./providers"
import { appleVault } from "./test-support"

describe("omnibox", () => {
  it("escapes XML special characters in suggestion descriptions", () => {
    const formatted = formatOmniboxDescription({
      title: `A & B <Corp> "Main"`,
      username: `user's@example.com`,
      host: "corp.example.com",
      vaultLabel: "Work & Ops",
    })
    expect(formatted).toBe(
      "<match>A &amp; B &lt;Corp&gt; &quot;Main&quot;</match> <dim>— user&apos;s@example.com · corp.example.com · Work &amp; Ops</dim>",
    )
  })

  describe("watchOmnibox", () => {
    let onChanged:
      | ((
          text: string,
          suggest: (items: { content: string; description: string }[]) => void,
        ) => void)
      | null = null
    let onEntered: ((text: string, disposition: string) => void) | null = null
    let tabsCreate: ReturnType<typeof vi.spyOn>
    let tabsUpdate: ReturnType<typeof vi.spyOn>

    beforeEach(() => {
      fakeBrowser.reset()
      onChanged = null
      onEntered = null
      vi.spyOn(fakeBrowser.omnibox, "setDefaultSuggestion").mockImplementation(
        () => {},
      )
      vi.spyOn(
        fakeBrowser.omnibox.onInputChanged,
        "addListener",
      ).mockImplementation((fn) => {
        onChanged = fn as typeof onChanged
      })
      vi.spyOn(
        fakeBrowser.omnibox.onInputEntered,
        "addListener",
      ).mockImplementation((fn) => {
        onEntered = fn as typeof onEntered
      })
      tabsCreate = vi
        .spyOn(fakeBrowser.tabs, "create")
        .mockResolvedValue({} as never)
      tabsUpdate = vi
        .spyOn(fakeBrowser.tabs, "update")
        .mockResolvedValue({} as never)
      vi.spyOn(fakeBrowser.tabs, "query").mockImplementation((async () => [
        { id: 42 },
      ]) as never)
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it("suggests deduplicated URLs from unlocked vaults and opens chosen or first match", async () => {
      const providers = {
        search: vi.fn(async () => [
          {
            id: "bw:1",
            kind: "bitwarden" as const,
            label: "Work",
            status: "ready" as const,
            logins: [
              { id: "1", title: "GitHub", username: "a", host: "github.com" },
              { id: "2", title: "GitHub 2", username: "b", host: "github.com" },
              {
                id: "3",
                title: "GitLab",
                username: "c",
                host: "gitlab.example.com",
              },
            ],
          },
          {
            id: "bw:2",
            kind: "bitwarden" as const,
            label: "Locked",
            status: "locked" as const,
            logins: [
              { id: "4", title: "Hidden", username: "d", host: "hidden.com" },
            ],
          },
        ]),
      } as unknown as Providers

      watchOmnibox(providers)
      expect(onChanged).not.toBeNull()
      expect(onEntered).not.toBeNull()

      const suggested = await new Promise<
        { content: string; description: string }[]
      >((resolve) => {
        onChanged?.("git", resolve)
      })
      expect(suggested).toHaveLength(2)
      expect(suggested.map((item) => item.content)).toEqual([
        "https://github.com/",
        "https://gitlab.example.com/",
      ])

      onEntered?.("https://gitlab.example.com/", "newForegroundTab")
      await vi.waitFor(() =>
        expect(tabsCreate).toHaveBeenCalledWith({
          url: "https://gitlab.example.com/",
          active: true,
        }),
      )

      onEntered?.("git", "currentTab")
      await vi.waitFor(() =>
        expect(tabsUpdate).toHaveBeenCalledWith(42, {
          url: "https://github.com/",
        }),
      )
    })

    it("keeps distinct Apple ports and safe paths when suggesting and opening services", async () => {
      const apple = new AppleProvider()
      vi.spyOn(apple, "vaults").mockResolvedValue([appleVault])
      vi.spyOn(apple.api, "listCodes").mockResolvedValue([])
      vi.spyOn(apple.helper, "query").mockResolvedValue({
        STATUS: 0,
        Entries: [
          { USR: "demo", customTitle: "Mail", sites: ["nas.example.org:8443"] },
          {
            USR: "demo",
            customTitle: "Files",
            sites: ["https://nas.example.org:9443/login?token=omit#omit"],
          },
          { USR: "second", sites: ["https://nas.example.org:9443/login"] },
        ],
      })
      watchOmnibox(new Providers([apple]))
      const query = "nas.example.org:9443"
      const suggested = await new Promise<{ content: string }[]>((resolve) =>
        onChanged?.(query, resolve),
      )
      expect(suggested.map((item) => item.content)).toEqual([
        "https://nas.example.org:9443/login",
        "https://nas.example.org:8443/",
      ])
      onEntered?.(query, "currentTab")
      await vi.waitFor(() =>
        expect(tabsUpdate).toHaveBeenCalledWith(42, {
          url: "https://nas.example.org:9443/login",
        }),
      )
    })

    it("preserves both navigation targets even if untitled Apple logins cannot be filled", async () => {
      const apple = new AppleProvider()
      vi.spyOn(apple, "vaults").mockResolvedValue([appleVault])
      vi.spyOn(apple.api, "listCodes").mockResolvedValue([])
      vi.spyOn(apple.helper, "query").mockResolvedValue({
        STATUS: 0,
        Entries: [8080, 9090].map((port) => ({
          USR: "demo",
          sites: [`localhost:${port}`],
        })),
      })
      watchOmnibox(new Providers([apple]))
      const items = await new Promise<{ content: string }[]>((resolve) =>
        onChanged?.("localhost:9090", resolve),
      )
      expect(items.map((item) => item.content)).toEqual([
        "http://localhost:9090/",
        "http://localhost:8080/",
      ])
      onEntered?.("localhost:7070", "newForegroundTab")
      await vi.waitFor(() =>
        expect(tabsCreate).toHaveBeenCalledWith({
          url: "http://localhost:7070/",
          active: true,
        }),
      )
    })

    it("suggests at most six sites and opens a typed site that no login has", async () => {
      const logins = Array.from({ length: 8 }, (_, index) => ({
        id: String(index),
        title: `Site ${index}`,
        username: "user",
        host: `site${index}.example`,
      }))
      const providers = {
        search: vi.fn(async (query: string) =>
          query === "site"
            ? [
                {
                  id: "bw:1",
                  kind: "bitwarden" as const,
                  label: "Work",
                  status: "ready" as const,
                  logins,
                },
              ]
            : [],
        ),
      } as unknown as Providers
      watchOmnibox(providers)

      const suggested = await new Promise<
        { content: string; description: string }[]
      >((resolve) => {
        onChanged?.("site", resolve)
      })
      expect(suggested.map((item) => item.content)).toEqual(
        logins.slice(0, 6).map((login) => `https://${login.host}/`),
      )

      onEntered?.("example.org", "currentTab")
      await vi.waitFor(() =>
        expect(tabsUpdate).toHaveBeenCalledWith(42, {
          url: "https://example.org/",
        }),
      )
    })
  })
})
