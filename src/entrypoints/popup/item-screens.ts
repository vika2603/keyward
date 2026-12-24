/**
 * The item and tool screens, kept out of the popup's first load and drawn as soon as the local
 * module is ready, without the delay of a Suspense fallback.
 */
export type ItemScreens = typeof import("./item-and-tool-view")

let loaded: ItemScreens | undefined

/** The screens, once they have loaded. */
export function loadedItemScreens(): ItemScreens | undefined {
  return loaded
}

export async function loadItemScreens(): Promise<ItemScreens> {
  loaded ??= await import("./item-and-tool-view")
  return loaded
}
