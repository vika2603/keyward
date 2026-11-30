import { spawnSync } from "node:child_process"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { REMOVAL_COMMAND, SETUP_COMMAND } from "./setup-command"

const STORE_EXTENSION_ID = "cogidagilmngdlihdjjccknibagpjimh"
const EXTRA_ID = "abcdefghijklmnopabcdefghijklmnop"
const SCRIPT = resolve(process.cwd(), "scripts/setup.sh")
const MANIFEST = "keyward.passwords.json"
const HELPER_CANDIDATES = [
  "/System/Cryptexes/App/System/Library/CoreServices/PasswordManagerBrowserExtensionHelper.app/Contents/MacOS/PasswordManagerBrowserExtensionHelper",
  "/System/Library/CoreServices/PasswordManagerBrowserExtensionHelper.app/Contents/MacOS/PasswordManagerBrowserExtensionHelper",
]
const HAS_MAC_HELPER =
  process.platform === "darwin" &&
  HELPER_CANDIDATES.some((candidate) => existsSync(candidate))

describe("setup commands", () => {
  it("runs setup.sh with no arguments", () => {
    expect(SETUP_COMMAND).toMatch(/\/scripts\/setup\.sh \| bash$/)
  })

  it("passes only --uninstall for removal", () => {
    expect(REMOVAL_COMMAND).toMatch(/\| bash -s -- --uninstall$/)
  })
})

describe.runIf(HAS_MAC_HELPER)("scripts/setup.sh on macOS", () => {
  const tempHomes: string[] = []

  const makeHome = () => {
    const home = mkdtempSync(join(tmpdir(), "keyward-setup-test-"))
    tempHomes.push(home)
    return home
  }

  const supportPath = (home: string, ...segments: string[]) =>
    join(home, "Library", "Application Support", ...segments)

  const installBrowser = (home: string, dataFolder: string) => {
    const dir = supportPath(home, dataFolder)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, "Local State"), "{}")
  }

  const runScript = (home: string, args: readonly string[]) =>
    spawnSync("/bin/sh", [SCRIPT, ...args], {
      env: { ...process.env, HOME: home },
      encoding: "utf8",
    })

  afterEach(() => {
    for (const home of tempHomes.splice(0)) {
      // Restore permissions in case a test locked a folder to exercise fallback or listing guards.
      const googleDir = supportPath(home, "Google")
      if (existsSync(googleDir)) chmodSync(googleDir, 0o755)
      const chromeDir = supportPath(home, "Google/Chrome")
      if (existsSync(chromeDir)) chmodSync(chromeDir, 0o755)
      rmSync(home, { recursive: true, force: true })
    }
  })

  it("defaults to the store ID with no args and writes to each installed browser's real host folder", () => {
    const home = makeHome()
    installBrowser(home, "Google/Chrome")
    installBrowser(home, "Dia/User Data")
    installBrowser(home, "Microsoft Edge")

    const install = runScript(home, [])
    expect(install.status).toBe(0)
    expect(install.stdout.trim()).toBe("OK")

    for (const folder of ["Google/Chrome", "Dia/User Data", "Microsoft Edge"]) {
      const file = supportPath(home, folder, "NativeMessagingHosts", MANIFEST)
      expect(existsSync(file)).toBe(true)
      const parsed = JSON.parse(readFileSync(file, "utf8")) as {
        name: string
        allowed_origins: string[]
      }
      expect(parsed.name).toBe("keyward.passwords")
      expect(parsed.allowed_origins).toEqual([
        `chrome-extension://${STORE_EXTENSION_ID}/`,
      ])
    }
    expect(existsSync(supportPath(home, "Vivaldi"))).toBe(false)
    expect(existsSync(supportPath(home, "Dia", "NativeMessagingHosts"))).toBe(
      false,
    )

    const uninstall = runScript(home, ["--uninstall"])
    expect(uninstall.status).toBe(0)
    expect(uninstall.stdout.trim()).toBe("OK")
    for (const folder of ["Google/Chrome", "Dia/User Data", "Microsoft Edge"]) {
      const file = supportPath(home, folder, "NativeMessagingHosts", MANIFEST)
      expect(existsSync(file)).toBe(false)
    }
  })

  it("appends extra extension IDs without duplicating the default store ID", () => {
    const home = makeHome()
    installBrowser(home, "Google/Chrome")

    const install = runScript(home, [STORE_EXTENSION_ID, EXTRA_ID, EXTRA_ID])
    expect(install.status).toBe(0)
    const file = supportPath(
      home,
      "Google/Chrome",
      "NativeMessagingHosts",
      MANIFEST,
    )
    const parsed = JSON.parse(readFileSync(file, "utf8")) as {
      allowed_origins: string[]
    }
    expect(parsed.allowed_origins).toEqual([
      `chrome-extension://${STORE_EXTENSION_ID}/`,
      `chrome-extension://${EXTRA_ID}/`,
    ])
  })

  it("writes to Chrome's host folder for Brave and falls back to Brave's own when Google is locked", () => {
    const home = makeHome()
    installBrowser(home, "BraveSoftware/Brave-Browser")

    const normal = runScript(home, [])
    expect(normal.status).toBe(0)
    expect(
      existsSync(
        supportPath(home, "Google/Chrome", "NativeMessagingHosts", MANIFEST),
      ),
    ).toBe(true)
    expect(
      existsSync(
        supportPath(
          home,
          "BraveSoftware/Brave-Browser",
          "NativeMessagingHosts",
          MANIFEST,
        ),
      ),
    ).toBe(false)

    const lockedHome = makeHome()
    installBrowser(lockedHome, "BraveSoftware/Brave-Browser")
    const googleDir = supportPath(lockedHome, "Google")
    mkdirSync(googleDir, { recursive: true })
    chmodSync(googleDir, 0o555)

    const fallback = runScript(lockedHome, [])
    expect(fallback.status).toBe(0)
    expect(
      existsSync(
        supportPath(
          lockedHome,
          "BraveSoftware/Brave-Browser",
          "NativeMessagingHosts",
          MANIFEST,
        ),
      ),
    ).toBe(true)

    const uninstall = runScript(lockedHome, ["--uninstall"])
    expect(uninstall.status).toBe(0)
    expect(
      existsSync(
        supportPath(
          lockedHome,
          "BraveSoftware/Brave-Browser",
          "NativeMessagingHosts",
          MANIFEST,
        ),
      ),
    ).toBe(false)
  })

  it("writes to Chrome's folder for ego lite, ignores manifest-only Chrome folders, and cleans up on uninstall", () => {
    const home = makeHome()
    installBrowser(home, "Citro Labs/ego lite")

    const install = runScript(home, [])
    expect(install.status).toBe(0)
    const chromeManifest = supportPath(
      home,
      "Google/Chrome",
      "NativeMessagingHosts",
      MANIFEST,
    )
    expect(existsSync(chromeManifest)).toBe(true)

    // After removing ego lite, the leftover Google/Chrome/NativeMessagingHosts folder alone must
    // not count as an installed Chrome, while --uninstall still removes the manifest.
    rmSync(supportPath(home, "Citro Labs"), { recursive: true, force: true })
    const reinstall = runScript(home, [])
    expect(reinstall.status).not.toBe(0)

    const uninstall = runScript(home, ["--uninstall"])
    expect(uninstall.status).toBe(0)
    expect(existsSync(chromeManifest)).toBe(false)
  })

  it("supports --user-data-dir for custom profiles and rejects the removed --browser option", () => {
    const home = makeHome()
    const profileDir = join(home, "custom-profile")
    mkdirSync(profileDir, { recursive: true })

    const install = runScript(home, ["--user-data-dir", profileDir])
    expect(install.status).toBe(0)
    const manifest = join(profileDir, "NativeMessagingHosts", MANIFEST)
    expect(existsSync(manifest)).toBe(true)

    const uninstall = runScript(home, [
      "--user-data-dir",
      profileDir,
      "--uninstall",
    ])
    expect(uninstall.status).toBe(0)
    expect(existsSync(manifest)).toBe(false)

    const removedOption = runScript(home, ["--browser", "chrome"])
    expect(removedOption.status).not.toBe(0)
    expect(removedOption.stderr).toContain("Unknown option: --browser")
  })

  it("detects Chrome even when directory globbing is disabled or parent listing is blocked", () => {
    const home = makeHome()
    const chromeDir = supportPath(home, "Google/Chrome")
    mkdirSync(join(chromeDir, "Default"), { recursive: true })
    mkdirSync(join(chromeDir, "NativeMessagingHosts"), { recursive: true })

    // BASH_ENV enabling noglob (set -f) must not make browser_installed miss Chrome.
    const bashEnv = join(home, "bashenv")
    writeFileSync(bashEnv, "set -f\n")
    const noglob = spawnSync("/bin/bash", [SCRIPT], {
      env: { ...process.env, HOME: home, BASH_ENV: bashEnv },
      encoding: "utf8",
    })
    expect(noglob.status).toBe(0)
    expect(existsSync(join(chromeDir, "NativeMessagingHosts", MANIFEST))).toBe(
      true,
    )

    // Execute-only parent directory (stat works on Default, opendir/glob fails) must still detect Chrome.
    rmSync(join(chromeDir, "NativeMessagingHosts", MANIFEST))
    chmodSync(chromeDir, 0o111)
    const noList = spawnSync("/bin/bash", [SCRIPT], {
      env: { ...process.env, HOME: home },
      encoding: "utf8",
    })
    expect(noList.status).toBe(0)
    expect(existsSync(join(chromeDir, "NativeMessagingHosts", MANIFEST))).toBe(
      true,
    )
  })
})
