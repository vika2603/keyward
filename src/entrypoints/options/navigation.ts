/** The settings page shown, named by the address's hash, such as "vaults" or "onboard". */
export function currentHash(): string {
  const page = location.hash.replace(/^#/, "").split("?")[0] ?? ""
  // Keep links to the previous locations of the global preferences working.
  if (page === "fill" || location.hash === "#vaults?section=save")
    return "general"
  return page
}

export function navigate(hash: string): void {
  location.hash = hash
}
