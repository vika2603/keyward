import type { HelperProblem } from "./helper-port"
import type { AppleState } from "./helper-session"

/** Whether the problem goes away only with the one-time setup on the Mac. */
export function isSetupProblem(problem: HelperProblem | undefined): boolean {
  return problem === "notSetUp" || problem === "otherExtension"
}

/** Whether the helper cannot be reached until the one-time setup on the Mac is done. */
export function needsSetup(state: AppleState): boolean {
  return state.phase === "unavailable" && isSetupProblem(state.problem)
}

/** The repository that publishes scripts/setup.sh. */
const REPOSITORY = "vika2603/keyward"
const SCRIPT_PATH = "main/scripts/setup.sh"
const SCRIPT_URL = `https://raw.githubusercontent.com/${REPOSITORY}/${SCRIPT_PATH}`

/** Where a person can read the script before running it. */
export const SETUP_SCRIPT_PAGE = `https://github.com/${REPOSITORY}/blob/${SCRIPT_PATH}`

/** The Terminal command that lets Keyward reach the Passwords helper. */
export const SETUP_COMMAND = `curl -fsSL ${SCRIPT_URL} | bash`

/** The Terminal command that takes the setup away again. */
export const REMOVAL_COMMAND = `curl -fsSL ${SCRIPT_URL} | bash -s -- --uninstall`
