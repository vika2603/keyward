import { storage } from "wxt/utils/storage"
import {
  DEFAULT_BASE_URLS,
  emptyForwardingSettings,
  type ForwardingService,
  type ForwardingSettings,
  isAliasDomain,
  needsForwardingDomain,
  validForwardingUrl,
} from "./email-forwarding"

/** Each service has its own local key. Only the settings page and background read the credentials. */
export function forwardingItem(service: ForwardingService) {
  return storage.defineItem<ForwardingSettings>(`local:emailAlias.${service}`, {
    fallback: emptyForwardingSettings,
  })
}

export async function forwardingReady(service: ForwardingService) {
  const settings = await forwardingItem(service).getValue()
  return isForwardingConfigured(service, settings)
}

export function isForwardingConfigured(
  service: ForwardingService,
  settings: ForwardingSettings,
) {
  return (
    !!settings.apiKey.trim() &&
    (!DEFAULT_BASE_URLS[service] ||
      validForwardingUrl(service, settings.baseUrl)) &&
    (!needsForwardingDomain(service) || isAliasDomain(settings.domain.trim()))
  )
}
