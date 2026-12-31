import { FIELD_ROLES, fieldLabels } from "@/lib/field-roles"
import { byLanguage, type Language } from "@/lib/i18n/language"
import { setFieldRole } from "@/lib/saved-fields"
import { frameDocument, sendToDocument } from "./page"
import { pauseSite } from "./site-pause"

const PAUSE_TIMES = ["quarter", "hour", "tab"] as const
/** Keep native menu labels separate from the full UI catalog. */
export const menuTitles = byLanguage({
  fill: ["Fill Login", "填充登录"],
  fillField: ["Fill This Field Only", "仅填充此字段"],
  pin: ["Pin on This Site", "在此网站置顶"],
  unpin: ["Unpin on This Site", "取消在此网站置顶"],
  detail: ["View Details", "查看详情"],
  edit: ["Edit Item…", "编辑条目…"],
  add: ["Add Login…", "添加登录项…"],
  search: ["Search Logins…", "搜索登录项…"],
  all: ["View All Logins…", "查看全部登录项…"],
  unlock: ["Unlock", "解锁"],
  generator: ["Open Generator…", "打开生成器…"],
  more: ["More", "更多"],
  site: ["Settings for This Site…", "此网站的设置…"],
  copyUsername: ["Copy Username", "复制用户名"],
  copyPassword: ["Copy Password", "复制密码"],
  copyCode: ["Copy Verification Code", "复制验证码"],
  generate: ["Generate Password and Copy", "生成密码并复制"],
  generateFill: ["Generate Password and Fill", "生成密码并填充"],
  copyIdentifier: ["Copy Element Identifier", "复制元素标识"],
  role: ["Set Field Type", "指定字段用途"],
  pause: ["Pause on This Site", "暂停此网站"],
  quarter: ["15 Minutes", "15 分钟"],
  hour: ["1 Hour", "1 小时"],
  tab: ["Until This Tab Closes", "直到关闭此标签页"],
  resume: ["Resume Keyward on This Site", "恢复此网站的 Keyward"],
})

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
  const key = await sendToDocument(tabId, target.documentId, {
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
