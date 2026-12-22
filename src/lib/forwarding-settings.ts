import { storage } from "wxt/utils/storage"
import {
  DEFAULT_BASE_URLS,
  emptyForwardingSettings,
  FORWARDING_SERVICES,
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

/** Return only service IDs to extension views. Never create an alias to check readiness. */
export async function configuredServices() {
  const items = await storage.getItems(FORWARDING_SERVICES.map(forwardingItem))
  return FORWARDING_SERVICES.filter((service, index) => {
    const settings = items[index]?.value as ForwardingSettings | undefined
    return !!settings && isForwardingConfigured(service, settings)
  })
}

export function isForwardingConfigured(
  service: ForwardingService,
  settings: ForwardingSettings,
) {
  return (
    !!settings.apiKey?.trim() &&
    (!DEFAULT_BASE_URLS[service] ||
      validForwardingUrl(service, settings.baseUrl)) &&
    (!needsForwardingDomain(service) ||
      isAliasDomain(settings.domain?.trim() ?? ""))
  )
}
