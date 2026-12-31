import type { Handlers } from "@/lib/messaging"
import type { BackgroundApi } from "../api"
import { openPopup } from "../popup-window"
import { welcomeOnly } from "./senders"

/** Requests from the welcome page, which a new install opens in a tab. */
export function welcomeHandlers() {
  return {
    "welcome.openPopup": welcomeOnly.ack(() => openPopup({ name: "main" })),
  } satisfies Partial<Handlers<BackgroundApi>>
}
