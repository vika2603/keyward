import { beforeEach, describe, expect, it } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { defaultGeneratorOptions } from "./generator"
import { generateForHost } from "./password-profile"
import { fieldRules, type SavedField } from "./saved-fields"
import {
  defaultSettings,
  getSettings,
  importedSettings,
  importedSitePreferences,
  MatchType,
  type Settings,
  settingsFile,
  sitePreferencesFile,
  siteSettingsFor,
  updateSettings,
} from "./settings"
import type { SiteEntry, SiteRule } from "./site-rules"

beforeEach(() => fakeBrowser.reset())

it("shares only sites and rules, preserving paused rules and rejecting partial replacements", async () => {
  const data = {
    rules: [
      { id: "work", name: "Work", behavior: { askSave: false }, paused: true },
    ],
    sites: [
      { site: "example.com", rules: ["work"], behavior: { autoSubmit: true } },
    ],
  }
  const settings = await updateSettings({ ...data, theme: "dark" })
  const file = sitePreferencesFile(settings)
  expect(importedSitePreferences(file)).toEqual(data)
  expect(
    importedSitePreferences(settingsFile(settings, defaultGeneratorOptions)),
  ).toEqual(data)
  expect(importedSettings(file)).toEqual(data)
  expect(
    importedSitePreferences({
      ...file,
      settings: { sites: data.sites, rules: [] },
    }),
  ).toBeNull()
  expect(
    importedSitePreferences({ ...file, settings: { rules: data.rules } }),
  ).toBeNull()
  expect(
    importedSitePreferences({ ...file, settings: { ...data, sites: [null] } }),
  ).toBeNull()
})

it("shares corrections only on request and never clears them with an older file", async () => {
  const settings = await getSettings()
  const field: SavedField = {
    origin: "https://login.example:8443",
    key: JSON.stringify(["text", "user", "", "form", ""]),
    role: "username",
  }
  const file = sitePreferencesFile(settings, [field])
  expect(importedSitePreferences(file)?.fieldRoles).toEqual([field])
  expect(
    importedSettings(settingsFile(settings, defaultGeneratorOptions, [field]))
      ?.fieldRoles,
  ).toEqual([field])
  await updateSettings({}, undefined, [field])
  const old = importedSitePreferences(sitePreferencesFile(settings))
  expect(old).not.toHaveProperty("fieldRoles")
  await updateSettings({}, undefined, old?.fieldRoles)
  expect(await fieldRules.getValue()).toEqual([field])
  for (const fields of [
    [field, field],
    [{ ...field, role: "currentPassword" }],
    [{ ...field, origin: "https://login.example/path" }],
    [{ ...field, key: "invalid" }],
    [{ ...field, value: "unwanted" }],
    [{ ...field, role: "auto" }],
  ]) {
    const invalid = {
      ...file,
      settings: { ...file.settings, fieldRoles: fields },
    }
    expect(importedSitePreferences(invalid)).toBeNull()
    expect(importedSettings(invalid)).toBeNull()
  }
  await updateSettings({}, undefined, [])
  expect(await fieldRules.getValue()).toEqual([])
})

it("keeps independent changes saved at the same time", async () => {
  await Promise.all([
    updateSettings({ askSave: false }),
    updateSettings({ askUpdate: false }),
    updateSettings({ theme: "dark" }),
  ])
  expect(await getSettings()).toMatchObject({
    askSave: false,
    askUpdate: false,
    theme: "dark",
  })
})

/** Rules as versions before 1.5 saved them: one site each, with one behavior. */
const oldRules = [
  {
    id: "r1",
    host: "example.com",
    match: MatchType.Host,
    backend: "bitwarden",
    behavior: "default",
  },
  {
    id: "r2",
    host: "^b\\.example$",
    isRegex: true,
    match: null,
    provider: "all",
    behavior: "noSave",
  },
  {
    id: "r3",
    host: "c.example",
    match: null,
    provider: "apple",
    behavior: "disabled",
    saveTargets: ["apple"],
  },
]

/**
 * The sites `oldRules` name, in this version's form. The hosts also keep the offers to save and
 * to update the general settings gave them, which the regular expression after them turns off.
 */
const upgradedSites: SiteEntry[] = [
  {
    site: "example.com",
    rules: [],
    behavior: {
      vaults: ["bitwarden"],
      match: MatchType.Host,
      askSave: true,
      askUpdate: true,
    },
  },
  {
    site: "/^b\\.example$/",
    rules: [],
    behavior: { askSave: false, askUpdate: false },
  },
  {
    site: "c.example",
    rules: [],
    behavior: {
      enabled: false,
      vaults: ["apple"],
      saveTargets: ["apple"],
      askSave: true,
      askUpdate: true,
    },
  },
]

describe("site rules saved by earlier versions", () => {
  it("become sites setting their items themselves, a backend read as the vaults of its kind", async () => {
    await fakeBrowser.storage.local.set({
      settings: {
        siteRules: oldRules,
        equivalentDomains: [["example.com", "example.org"]],
      },
    })
    const settings = await getSettings()
    expect(settings.sites).toEqual(upgradedSites)
    expect(settings.rules).toEqual([])
    expect(settings.equivalentDomains).toEqual([["example.com", "example.org"]])
  })

  it("keep the general settings in force when they were saved", async () => {
    await fakeBrowser.storage.local.set({
      settings: { siteRules: oldRules, askSave: false, askUpdate: true },
    })
    const { sites } = await getSettings()
    expect(sites[0]?.behavior).toMatchObject({
      askSave: false,
      askUpdate: true,
    })
  })

  it("read the same each time, and are saved in this version's form with the next change", async () => {
    await fakeBrowser.storage.local.set({ settings: { siteRules: oldRules } })
    const first = await getSettings()
    expect(await getSettings()).toEqual(first)
    await updateSettings({ askSave: false })
    const { settings } = await fakeBrowser.storage.local.get("settings")
    expect(settings).not.toHaveProperty("siteRules")
    expect(settings).toMatchObject({ sites: upgradedSites, rules: [] })
  })
})

describe("stored settings", () => {
  it("keep a setting only with a value it can hold", async () => {
    await fakeBrowser.storage.local.set({
      settings: {
        askSave: false,
        theme: "dark",
        clipboardClearSeconds: null,
        defaultSaveTarget: "apple",
        menuTrigger: "hover",
        autoLockMinutes: 7,
        density: 1,
        askUpdate: "no",
      },
    })
    expect(await getSettings()).toMatchObject({
      askSave: false,
      theme: "dark",
      clipboardClearSeconds: null,
      defaultSaveTarget: "apple",
      menuTrigger: defaultSettings.menuTrigger,
      autoLockMinutes: defaultSettings.autoLockMinutes,
      density: defaultSettings.density,
      askUpdate: defaultSettings.askUpdate,
    })
  })
})

describe("siteSettingsFor", () => {
  it("takes what the site and its rules set and the general settings for the rest", () => {
    const settings: Settings = {
      ...defaultSettings,
      askUpdate: false,
      rules: [
        { id: "work", name: "Work", behavior: { vaults: ["bitwarden"] } },
      ],
      sites: [
        { site: "example.com", rules: ["work"], behavior: {} },
        ...upgradedSites.slice(1),
      ],
    }
    expect(siteSettingsFor(settings, "www.example.com")).toMatchObject({
      enabled: true,
      askSave: true,
      askUpdate: false,
      vaults: ["bitwarden"],
      defaultMatch: MatchType.Domain,
      saveTargets: [],
    })
    expect(siteSettingsFor(settings, "b.example")).toMatchObject({
      askSave: false,
      askUpdate: false,
      vaults: null,
    })
    expect(siteSettingsFor(settings, "c.example")).toMatchObject({
      enabled: false,
      saveTargets: ["apple"],
    })
  })
})

describe("a settings file", () => {
  const rule: SiteRule = {
    id: "rule-1",
    name: "Work",
    behavior: {
      askSave: false,
      match: MatchType.Exact,
      vaults: ["bitwarden:work"],
      saveTargets: ["bitwarden:work"],
    },
  }
  const sites: SiteEntry[] = [
    { site: "example.com", rules: ["rule-1"], behavior: { autoSubmit: true } },
    { site: "/^app-\\d+\\.example\\.com$/", rules: [], behavior: {} },
  ]
  /** Every exported setting with a value other than its default, so a dropped one shows. */
  const changed: Settings = {
    ...defaultSettings,
    menuTrigger: "click",
    crossSiteFrames: false,
    autoSubmit: true,
    askSave: false,
    askUpdate: false,
    takeOverSaving: false,
    takeOverPasskeys: false,
    contextMenu: false,
    clipboardClearSeconds: 120,
    defaultMatch: MatchType.Host,
    defaultSaveTarget: "apple",
    rules: [rule],
    sites,
    equivalentDomains: [["example.com", "example.org"]],
  }
  const read = (file: unknown) =>
    importedSettings(JSON.parse(JSON.stringify(file)))

  it("brings back every setting the export wrote", () => {
    const file = settingsFile(changed, {
      ...defaultGeneratorOptions,
      length: 31,
    })
    expect(read(file)).toEqual(file.settings)
    expect(file.settings).toMatchObject({
      takeOverSaving: false,
      takeOverPasskeys: false,
      contextMenu: false,
    })
  })

  it("exports only generation preferences and ignores absent or invalid defaults", () => {
    const options = {
      ...defaultGeneratorOptions,
      length: 37,
      symbolSet: "!".repeat(110),
      history: ["omitted"],
    }
    const file = settingsFile(changed, options)
    expect(file.settings.generatorOptions).not.toHaveProperty("history")
    expect(read(file)?.generatorOptions).toEqual({
      ...defaultGeneratorOptions,
      length: 37,
      symbolSet: options.symbolSet,
    })
    expect(read(sitePreferencesFile(changed))).not.toHaveProperty(
      "generatorOptions",
    )
    for (const bad of [
      undefined,
      null,
      { length: 36 },
      { ...options, symbolSet: "  " },
      { ...options, length: 129 },
    ]) {
      expect(
        read({
          ...file,
          settings: { ...file.settings, generatorOptions: bad },
        }),
      ).not.toHaveProperty("generatorOptions")
    }
  })

  it("applies global enablement and vault filters only to inherited fields", async () => {
    const settings = await updateSettings({
      defaultEnabled: false,
      defaultVaults: ["apple"],
      sites: [
        {
          site: "github.com",
          rules: [],
          behavior: { enabled: true, vaults: ["bitwarden"] },
        },
      ],
    })
    expect(siteSettingsFor(await getSettings(), "example.com")).toMatchObject({
      enabled: false,
      vaults: ["apple"],
    })
    expect(siteSettingsFor(settings, "github.com")).toMatchObject({
      enabled: true,
      vaults: ["bitwarden"],
    })
    expect(read(settingsFile(settings, defaultGeneratorOptions))).toMatchObject(
      { defaultEnabled: false, defaultVaults: ["apple"] },
    )
  })

  it("leaves out values the settings could not hold", () => {
    const file = settingsFile(changed, {
      ...defaultGeneratorOptions,
      length: 31,
    })
    const imported = read({
      ...file,
      settings: {
        ...file.settings,
        menuTrigger: "hover",
        askSave: "false",
        clipboardClearSeconds: 45,
        defaultMatch: 9,
        rules: [
          rule,
          { ...rule, id: "rule-2", name: " " },
          {
            ...rule,
            id: "rule-3",
            behavior: { provider: "lastpass", menuTrigger: "click" },
          },
          { ...rule, name: "Same ID" },
        ],
        sites: [
          ...sites,
          { site: "https://a.example/", rules: [], behavior: {} },
          { site: "b.example", rules: ["rule-1", "gone"], behavior: {} },
          { site: "example.com", rules: [], behavior: { enabled: false } },
        ],
        equivalentDomains: [
          ["only-one.example.com"],
          ["a.example", "b.example"],
        ],
      },
    })
    expect(imported).not.toHaveProperty("menuTrigger")
    expect(imported).not.toHaveProperty("askSave")
    expect(imported).not.toHaveProperty("clipboardClearSeconds")
    expect(imported).not.toHaveProperty("defaultMatch")
    // A rule keeps the items it holds valid values for.
    expect(imported?.rules).toEqual([
      rule,
      { ...rule, id: "rule-3", behavior: { menuTrigger: "click" } },
    ])
    expect(imported?.sites).toEqual([
      ...sites,
      { site: "b.example", rules: ["rule-1"], behavior: {} },
    ])
    expect(imported?.equivalentDomains).toEqual([["a.example", "b.example"]])
  })

  it("reads the site rules of a file of a version before 1.5 against the general settings it holds", () => {
    const imported = read({
      format: "keyward-settings",
      settings: { siteRules: oldRules, askSave: false },
    })
    expect(imported?.sites?.[0]?.behavior).toMatchObject({
      askSave: false,
      askUpdate: true,
    })
  })

  it("takes the sites and equivalent domains a file of a version before 1.5 holds", () => {
    const imported = read({
      format: "keyward-settings",
      settings: {
        siteRules: oldRules,
        equivalentDomains: [
          ["example.com", "/^app-\\d+\\.internal\\.net$/"],
          ["10.0.*.*"],
          ["*"],
          ["only-one.example.com"],
        ],
      },
    })
    expect(imported).toEqual({
      sites: upgradedSites,
      equivalentDomains: [
        ["example.com", "/^app-\\d+\\.internal\\.net$/"],
        ["10.0.*.*"],
      ],
    })
  })
})

describe("generateForHost", () => {
  it("applies built-in limits unless an explicit generator takes precedence", async () => {
    expect(await generateForHost("passport.baidu.com")).toHaveLength(14)
    await updateSettings({
      sites: [
        {
          site: "baidu.com",
          rules: [],
          behavior: { generator: { ...defaultGeneratorOptions, length: 22 } },
        },
      ],
    })
    expect(await generateForHost("passport.baidu.com")).toHaveLength(22)
  })
  it("takes a site's password options over the generator's own", async () => {
    const short = { ...defaultGeneratorOptions, length: 12, symbols: false }
    await updateSettings({
      sites: [
        { site: "example.com", rules: [], behavior: { generator: short } },
      ],
    })
    expect(await generateForHost("accounts.example.com")).toMatch(
      /^[A-Za-z0-9]{12}$/,
    )
    expect(await generateForHost("other.example.org")).toHaveLength(20)
    expect(await generateForHost(null)).toHaveLength(20)
  })
})
