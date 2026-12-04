import { describe, expect, it } from "vitest"
import { t } from "@/lib/i18n"
import { behaviorChips } from "./site-rule-names"

describe("behaviorChips", () => {
  it("labels each on/off item by its value and leaves out the items not set", () => {
    const chips = behaviorChips(
      {
        enabled: false,
        autoSubmit: true,
        crossSiteFrames: false,
        httpAuth: true,
        takeOverPasskeys: false,
        askSave: true,
        askUpdate: false,
      },
      new Map(),
    )
    expect(chips).toEqual([
      t("options.sites.chip.disabled"),
      t("options.sites.chip.autoSubmit"),
      t("options.sites.chip.noCrossSiteFrames"),
      t("options.sites.chip.httpAuth"),
      t("options.sites.chip.passkeysBrowser"),
      t("options.sites.chip.askSave"),
      t("options.sites.chip.noUpdate"),
    ])
    expect(
      behaviorChips(
        { enabled: true, takeOverPasskeys: true, menuTrigger: "off" },
        new Map(),
      ),
    ).toEqual([
      t("options.sites.chip.enabled"),
      t("options.sites.chip.menuOff"),
      t("options.sites.chip.passkeysMenu"),
    ])
    expect(behaviorChips({}, new Map())).toEqual([])
  })
})
