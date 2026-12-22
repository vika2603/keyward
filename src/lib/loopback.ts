// Keep this check independent of the public suffix list: it runs in every frame.
/** Whether `host` refers to the local loopback interface (`localhost`, `*.localhost`, `127.0.0.1`, `::1`). */
export function isLoopbackHost(host: string): boolean {
  const lower = host.toLowerCase().replace(/\.$/, "")
  return (
    lower === "localhost" ||
    lower.endsWith(".localhost") ||
    lower === "127.0.0.1" ||
    lower === "::1" ||
    lower === "[::1]"
  )
}
