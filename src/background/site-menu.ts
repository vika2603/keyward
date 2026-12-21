import { FIELD_ROLES, fieldLabels } from "@/lib/field-roles"
import type { Language } from "@/lib/i18n/language"
import { setFieldRole } from "@/lib/saved-fields"
import { frameDocument, sendToDocument } from "./page"
import { pauseSite } from "./site-pause"

const PAUSE_TIMES = ["quarter", "hour", "tab"] as const
/** Keep native menu labels separate from the full UI catalog. */
export const menuTitles = {
  "zh-CN": {
    fill: "填充登录",
    fillField: "仅填充此字段",
    pin: "在此网站置顶",
    unpin: "取消在此网站置顶",
    detail: "查看详情",
    edit: "编辑条目…",
    add: "添加登录项…",
    search: "搜索登录项…",
    all: "查看全部登录项…",
    unlock: "解锁",
    generator: "打开生成器…",
    more: "更多",
    site: "此网站的设置…",
    copyUsername: "复制用户名",
    copyPassword: "复制密码",
    copyCode: "复制验证码",
    generate: "生成密码并复制",
    generateFill: "生成密码并填充",
    copyIdentifier: "复制元素标识",
    role: "指定字段用途",
    pause: "暂停此网站",
    quarter: "15 分钟",
    hour: "1 小时",
    tab: "直到关闭此标签页",
    resume: "恢复此网站的 Keyward",
  },
  en: {
    fill: "Fill Login",
    fillField: "Fill This Field Only",
    pin: "Pin on This Site",
    unpin: "Unpin on This Site",
    detail: "View Details",
    edit: "Edit Item…",
    add: "Add Login…",
    search: "Search Logins…",
    all: "View All Logins…",
    unlock: "Unlock",
    generator: "Open Generator…",
    more: "More",
    site: "Settings for This Site…",
    copyUsername: "Copy Username",
    copyPassword: "Copy Password",
    copyCode: "Copy Verification Code",
    generate: "Generate Password and Copy",
    generateFill: "Generate Password and Fill",
    copyIdentifier: "Copy Element Identifier",
    role: "Set Field Type",
    pause: "Pause on This Site",
    quarter: "15 Minutes",
    hour: "1 Hour",
    tab: "Until This Tab Closes",
    resume: "Resume Keyward on This Site",
  },
}

export type AddMenu = (
  item: Browser.contextMenus.CreateProperties & { id: string },
) => void

export function addFieldMenu(add: AddMenu, lang: Language) {
  const label = menuTitles[lang]
  const roleMenu = "loginMenus.role"
  const contexts: Browser.contextMenus.CreateProperties["contexts"] = [
    "editable",
  ]
  add({ id: roleMenu, title: label.role, contexts })
  for (const role of FIELD_ROLES) {
    if (role === "unknown")
      add({
        id: "loginMenus.role.divider",
        parentId: roleMenu,
        type: "separator",
        contexts,
      })
    add({
      id: `${roleMenu}.${role}`,
      title: fieldLabels[lang][role],
      parentId: roleMenu,
      contexts,
    })
  }
}
export function addPauseMenu(add: AddMenu, lang: Language, more: string) {
  const label = menuTitles[lang]
  const pauseMenu = "loginMenus.pause"
  add({ id: pauseMenu, title: label.pause, parentId: more })
  for (const choice of PAUSE_TIMES)
    add({
      id: `${pauseMenu}.${choice}`,
      title: label[choice],
      parentId: pauseMenu,
    })
}

export async function siteToolClick(
  id: string,
  tabId: number,
  frameId: number,
  page: URL,
) {
  const choice = [...PAUSE_TIMES, "resume" as const].find(
    (time) => id === `loginMenus.pause.${time}`,
  )
  if (choice) return pauseSite(tabId, page.hostname, choice)
  const role = FIELD_ROLES.find((item) => id === `loginMenus.role.${item}`)
  if (!role) return
  const target = await frameDocument(tabId, frameId)
  if (!target) return
  const origin = target.page.origin
  const key = await sendToDocument<unknown>(tabId, target.documentId, {
    type: "setFieldRole",
    origin,
    role,
  })
  if (typeof key !== "string" || key.length > 4096) return
  await setFieldRole(origin, key, role)
  await sendToDocument(tabId, target.documentId, {
    type: "fieldRoleSaved",
    origin,
    role,
  })
}
