/** Fold case and accents the same way for the query and the text being searched. */
function foldSearchText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
}

/** Split a query once per search. Every word must match, and an empty query matches nothing. */
export function searchMatcher(query: string): (text: string) => boolean {
  const words = foldSearchText(query).split(/\s+/).filter(Boolean)
  if (!words.length) return () => false
  return (text) => {
    const folded = foldSearchText(text)
    return words.every((word) => folded.includes(word))
  }
}
