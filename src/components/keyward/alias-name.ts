import {
  type AliasMethod,
  isForwardingService,
  SERVICE_NAMES,
} from "@/lib/email-forwarding"
import { t } from "@/lib/i18n"

/** Apart from `alias-methods.ts`, which the background shares, so that it carries no message catalog. */
export function aliasName(method: AliasMethod) {
  if (!isForwardingService(method)) return t(`options.email.${method}`)
  return SERVICE_NAMES.find(([key]) => key === method)?.[1] ?? method
}
