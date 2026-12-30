import type { ExtensionHarness } from "./harness"

export async function enableLogging(extension: ExtensionHarness) {
  const page = await extension.openExtensionPage("options.html#general")
  page.setDefaultTimeout(5000)
  await page
    .getByRole("switch", { name: /^(Enable logging|启用日志)$/ })
    .click()
  await page.getByRole("combobox", { name: /^(Log level|日志级别)$/ }).click()
  await page.getByRole("option", { name: "TRACE", exact: true }).click()
  await page
    .getByRole("navigation")
    .getByRole("link", { name: /^(Logs|日志)$/ })
    .waitFor()
  return page
}
