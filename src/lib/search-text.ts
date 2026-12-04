/** Normalizes text for accent-insensitive search by stripping Unicode NFD combining diacritics. */
export function foldSearchText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
}

/** Whether a text contains every word of the query, ignoring case and diacritics. */
export function textMatchesQuery(text: string, query: string): boolean {
  const words = foldSearchText(query).split(/\s+/).filter(Boolean)
  const foldedText = foldSearchText(text)
  return words.length > 0 && words.every((word) => foldedText.includes(word))
}
