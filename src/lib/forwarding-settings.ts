import { storage } from "wxt/utils/storage"
import {
  emptyForwardingSettings,
  type ForwardingService,
  type ForwardingSettings,
  needsForwardingDomain,
} from "./email-forwarding"

/** Each service has its own local key. Only the settings page and background read the credentials. */
export function forwardingItem(service: ForwardingService) {
  return storage.defineItem<ForwardingSettings>(`local:emailAlias.${service}`, {
    fallback: emptyForwardingSettings,
  })
}

export async function forwardingReady(service: ForwardingService) {
  const settings = await forwardingItem(service).getValue()
  return (
    !!settings.apiKey.trim() &&
    (!needsForwardingDomain(service) || !!settings.domain.trim())
  )
}
