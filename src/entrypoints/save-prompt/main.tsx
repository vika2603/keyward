import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "@/assets/tailwind.css"
import { Announcer } from "@/components/keyward/announcer"
import { App } from "./App"

const root = document.getElementById("root")
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Announcer />
      <App />
    </StrictMode>,
  )
}
