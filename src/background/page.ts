import { localActivity } from "@/lib/activity-details"
import { diagnostics } from "@/lib/diagnostics"
import { isWebUrl, parseUrl } from "@/lib/site"
import {
  type ContentMessage,
  type ContentMethod,
  type ContentReply,
  contentEnvelope,
} from "./api"

export function webPage(url: string | undefined): URL | null {
  return isWebUrl(url) ? parseUrl(url) : null
}

/** Panels follow their own window. Other views follow the last focused normal window. */
export async function activeTab(
  windowId?: number,
): Promise<Browser.tabs.Tab | undefined> {
  if (windowId === undefined) {
    const window = await browser.windows
      .getLastFocused({ windowTypes: ["normal"] })
      .catch(() => null)
    windowId = window?.id
  }
  if (windowId === undefined) return undefined
  const [tab] = await browser.tabs.query({ active: true, windowId })
  return tab
}

export async function frameUrl(
  tabId: number,
  frameId: number,
): Promise<URL | null> {
  try {
    const frame = await browser.webNavigation.getFrame({ tabId, frameId })
    return webPage(frame?.url)
  } catch {
    return null
  }
}

/** A frame's current document: its page, and the ID that reaches this document and no later one. */
export interface FrameDocument {
  page: URL
  documentId: string
}

export async function frameDocument(
  tabId: number,
  frameId: number,
): Promise<FrameDocument | null> {
  try {
    const frame = await browser.webNavigation.getFrame({ tabId, frameId })
    const page = webPage(frame?.url)
    return page && frame?.documentId
      ? { page, documentId: frame.documentId }
      : null
  } catch {
    return null
  }
}

function sendToPage<K extends ContentMethod>(
  tabId: number,
  message: ContentMessage<K>,
  target: { documentId: string } | { frameId: number } | null,
  parentId?: number,
): Promise<ContentReply<K>> {
  const envelope = contentEnvelope(message)
  const send = () =>
    target === null
      ? browser.tabs.sendMessage(tabId, envelope)
      : browser.tabs.sendMessage(tabId, envelope, target)
  if (diagnostics.enabled) {
    const destination = target && "frameId" in target ? "frame" : "document"
    const origin =
      "origin" in message && typeof message.origin === "string"
        ? webPage(message.origin)
        : null
    return diagnostics.track(
      {
        channel: "page",
        source: "background",
        operation: message.type,
        parentId,
        ...(origin && { host: origin.hostname }),
        params: {
          ...localActivity.parameters(message.type, message),
          target: target ? destination : "allFrames",
          ...(target &&
            "frameId" in target && { isTopFrame: target.frameId === 0 }),
        },
      },
      send,
    )
  }
  return send()
}

/** The configuration notice goes to all frames without sharing the changed values. */
export function notifyConfigChanged(tabId: number) {
  return sendToPage(tabId, { type: "config.changed" }, null)
}

/**
 * Sends a message to one document of a tab. Once its frame has navigated to another document, the
 * browser delivers nothing and rejects, as it does when the document has no content script.
 */
export function sendToDocument<K extends ContentMethod>(
  tabId: number,
  documentId: string,
  message: ContentMessage<K>,
  parentId?: number,
): Promise<ContentReply<K>> {
  return sendToPage(tabId, message, { documentId }, parentId)
}

export function sendToFrame<K extends ContentMethod>(
  tabId: number,
  frameId: number,
  message: ContentMessage<K>,
  parentId?: number,
): Promise<ContentReply<K>> {
  return sendToPage(tabId, message, { frameId }, parentId)
}
