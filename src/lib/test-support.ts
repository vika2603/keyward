import { expect } from "vitest"
import type { ErrorCode } from "./error-codes"

/** Check the wire code. Error text can vary by provider and must not be matched in the UI. */
export function expectErrorCode(request: Promise<unknown>, code: ErrorCode) {
  return expect(request).rejects.toMatchObject({ code })
}
