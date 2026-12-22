import { type ReactNode, StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "@/assets/tailwind.css"

/** All React extension pages share the same root, strict mode and stylesheet. */
export function mountPage(page: ReactNode): void {
  const root = document.getElementById("root")
  if (root) createRoot(root).render(<StrictMode>{page}</StrictMode>)
}
