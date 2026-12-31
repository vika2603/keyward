import {
  GlobeIcon,
  MailIcon,
  SlidersHorizontalIcon,
  VaultIcon,
} from "lucide-react"
import { t } from "@/lib/i18n"

// Destinations shared by the settings navigation and quick actions.
export const settingsSections = (
  [
    { hash: "vaults", Icon: VaultIcon },
    { hash: "general", Icon: SlidersHorizontalIcon },
    { hash: "email", Icon: MailIcon },
    { hash: "sites", Icon: GlobeIcon },
  ] as const
).map(({ hash, Icon }) => {
  const key = `options.${hash}.title` as const
  return { hash, Icon, key, title: () => t(key) }
})
