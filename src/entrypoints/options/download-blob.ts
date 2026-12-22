/** Downloads prepared content and releases its object URL even when the click fails. */
export function downloadBlob(
  filename: string,
  blob: Blob,
  releaseDelayMs = 0,
): void {
  const url = URL.createObjectURL(blob)
  try {
    const link = document.createElement("a")
    link.href = url
    link.download = filename
    link.click()
  } finally {
    if (releaseDelayMs > 0) {
      setTimeout(() => URL.revokeObjectURL(url), releaseDelayMs)
    } else {
      URL.revokeObjectURL(url)
    }
  }
}
