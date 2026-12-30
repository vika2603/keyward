import type { Handlers } from "@/lib/messaging"
import type { BackgroundApi } from "../api"
import type { HttpAuth } from "../http-auth"
import { MAX_PASSWORD_LENGTH } from "../limits"
import { popupOnly } from "./request-context"
import { requireText } from "./validation"

/** Requests from the popup that lists the logins of a site asking through the browser's dialog. */
export function httpAuthHandlers(httpAuth: HttpAuth) {
  return {
    "popup.httpAuth": {
      allow: popupOnly,
      handle: (_, sender) => httpAuth.view(sender.activityId),
    },
    "popup.answerHttpAuth": {
      allow: popupOnly,
      handle: async ({ requestId, vaultId, loginId }, sender) => {
        await httpAuth.answer(
          requireText(requestId, "requestId"),
          requireText(vaultId, "vaultId"),
          requireText(loginId, "loginId"),
          sender.activityId,
        )
        return null
      },
    },
    "popup.answerTypedHttpAuth": {
      allow: popupOnly,
      handle: async ({ requestId, username, password }) => {
        await httpAuth.answerTyped(
          requireText(requestId, "requestId"),
          requireText(username, "username"),
          requireText(password, "password", MAX_PASSWORD_LENGTH),
        )
        return null
      },
    },
    "popup.declineHttpAuth": {
      allow: popupOnly,
      handle: () => {
        httpAuth.decline()
        return null
      },
    },
  } satisfies Partial<Handlers<BackgroundApi>>
}
