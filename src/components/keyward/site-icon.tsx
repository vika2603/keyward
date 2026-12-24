import { GlobeIcon } from "lucide-react"
import { useEffect, useState } from "react"
import { type IconTone, iconToneOf, isGreyIcon } from "@/lib/icon-tone"
import { cn } from "@/lib/utils"
import { cachedFavicon, lookupFavicon } from "./favicon"

interface IconLook {
  tone: IconTone
  grey: boolean
}

/**
 * How a loaded favicon is drawn. The browser keeps the variant a site served for the tab strip's
 * colour at the time of the visit, so the same site's icon may be black or white.
 */
function lookOf(image: HTMLImageElement): IconLook {
  const size = 16
  const canvas = document.createElement("canvas")
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext("2d", { willReadFrequently: true })
  if (!context) return { tone: null, grey: false }
  try {
    context.drawImage(image, 0, 0, size, size)
    const pixels = context.getImageData(0, 0, size, size).data
    return { tone: iconToneOf(pixels), grey: isGreyIcon(pixels) }
  } catch {
    return { tone: null, grey: false }
  }
}

/** The host's icon address; null when there is none, undefined while it is being looked up. */
function useFavicon(host: string | undefined): string | null | undefined {
  const [looked, setLooked] = useState<{
    host: string
    found: string | null
  } | null>(null)
  const cached = host ? cachedFavicon(host) : null
  useEffect(() => {
    if (!host || cached !== undefined) return
    let current = true
    void lookupFavicon(host).then((found) => {
      if (current) setLooked({ host, found })
    })
    return () => {
      current = false
    }
  }, [host, cached])
  if (cached !== undefined) return cached
  return looked && looked.host === host ? looked.found : undefined
}

/**
 * A site's icon from the browser's own favicon cache, so no other server learns which sites the
 * logins are for. A missing icon falls back to the item's initial or a globe in a site heading.
 */
export function SiteIcon({
  host,
  text,
  flush = false,
  className,
}: {
  host?: string
  /** Item initials stand in for a missing favicon. A site heading uses a globe. */
  text?: string
  /** Draws a favicon out to the edges, for an icon that starts a column of text and fields. */
  flush?: boolean
  className?: string
}) {
  const icon = useFavicon(host)
  const [failed, setFailed] = useState(false)
  const [look, setLook] = useState<IconLook>({ tone: null, grey: false })
  const fallback =
    text === undefined ? (
      <GlobeIcon className="size-4" />
    ) : (
      ([...text.replace(/^www\./i, "").trim()][0]?.toUpperCase() ?? "?")
    )
  const favicon = Boolean(icon) && !failed
  // A one-tone grey glyph is drawn black, or white on the dark theme, whichever variant the
  // browser kept; a one-tone coloured icon keeps its colours on a tile of the other tone.
  const recolored = favicon && look.tone !== null && look.grey
  const tileTone = favicon && !look.grey ? look.tone : null
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex size-8 shrink-0 items-center justify-center text-sm font-medium text-muted-foreground",
        // Tinted rather than a color of its own, so the disc shows on every surface.
        !favicon && text !== undefined && "rounded-full bg-foreground/6",
        tileTone && "rounded-md",
        className,
        // A dark icon on a light tile and a light one on a dark tile, hovered or not.
        tileTone === "dark" && "dark:bg-neutral-100!",
        tileTone === "light" && "bg-neutral-800!",
      )}
    >
      {favicon ? (
        <img
          draggable={false}
          alt=""
          className={cn(
            flush && !tileTone ? "size-full" : "size-[70%]",
            recolored && "brightness-0 dark:invert",
          )}
          src={icon ?? undefined}
          onLoad={(event) => setLook(lookOf(event.currentTarget))}
          onError={() => setFailed(true)}
        />
      ) : (
        fallback
      )}
    </span>
  )
}
