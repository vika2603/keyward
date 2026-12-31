import { mountPage } from "@/components/keyward/mount-page"
import { App } from "./App"

// The destination restores its scroll once its content is ready.
history.scrollRestoration = "manual"
mountPage(<App />)
