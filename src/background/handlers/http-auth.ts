import type { Handlers } from "@/lib/messaging"
import type { BackgroundApi } from "../api"
import type { HttpAuth } from "../http-auth"
import { MAX_PASSWORD_LENGTH } from "../limits"
import { popupOnly } from "./senders"
import { requireText } from "./validation"

/** Requests from the popup that lists the logins of a site asking through the browser's dialog. */
export function httpAuthHandlers(httpAuth: HttpAuth) {
  return {
    "popup.httpAuth": popupOnly((_, sender) =>
      httpAuth.view(sender.activityId),
    ),
    "popup.answerHttpAuth": popupOnly.ack(
      ({ requestId, vaultId, loginId }, sender) =>
        httpAuth.answer(
          requireText(requestId, "requestId"),
          requireText(vaultId, "vaultId"),
          requireText(loginId, "loginId"),
          sender.activityId,
        ),
    ),
    "popup.answerTypedHttpAuth": popupOnly.ack(
      ({ requestId, username, password }) =>
        httpAuth.answerTyped(
          requireText(requestId, "requestId"),
          requireText(username, "username"),
          requireText(password, "password", MAX_PASSWORD_LENGTH),
        ),
    ),
    "popup.declineHttpAuth": popupOnly(() => {
      httpAuth.decline()
      return null
    }),
  } satisfies Partial<Handlers<BackgroundApi>>
}
