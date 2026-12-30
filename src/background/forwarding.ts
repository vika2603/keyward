import type { ForwardingService } from "@/lib/email-forwarding"
import { createForwardedAlias } from "@/lib/email-forwarding-api"
import { forwardingItem } from "@/lib/forwarding-settings"
import { addShownNow } from "./history"

export async function forwardedEmail(
  service: ForwardingService,
  host: string | null,
  parentId?: number,
) {
  const settings = await forwardingItem(service).getValue()
  const alias = await createForwardedAlias(
    {
      service,
      apiKey: settings.apiKey,
      domain: settings.domain || undefined,
      baseUrl: settings.baseUrl || undefined,
      website: settings.includeWebsite ? (host ?? undefined) : undefined,
    },
    parentId,
  )
  await addShownNow(alias, "username", async () => host)
  return alias
}
