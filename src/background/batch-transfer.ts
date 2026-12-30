import {
  type ExistingLogin,
  type Folder,
  type LoginSummary,
  type NoteSummary,
  VaultError,
  type VaultProvider,
} from "@/lib/providers/types"
import { parentArg } from "@/lib/trace-method"
import {
  type FullLogin,
  loginCopyOf,
  primaryUrlOf,
  readFullLogin,
  readFullNote,
} from "./full-item"
import type { Providers } from "./providers"
import { VaultSteps } from "./vault-step"

export type BatchConflictMode = "skip" | "update" | "create"

export interface BatchTransferInput {
  sourceVaultId: string
  targetVaultId: string
  /** `"all"` for the entire vault, `"none"` for unfiled items, or a specific folder ID. */
  folderId: string
  includeSubfolders: boolean
  conflict: BatchConflictMode
  move: boolean
}

export interface BatchTransferResult {
  created: number
  updated: number
  skipped: number
  moved: number
  /**
   * Items the target took whose originals a move could not put in the trash; left out by an older
   * background.
   */
  kept?: number
  failed: number
}

function selectedFolderIds(
  folders: readonly Folder[],
  folderId: string,
  includeSubfolders: boolean,
): Set<string> | null {
  if (folderId === "all" || folderId === "none") return null
  const root = folders.find((folder) => folder.id === folderId)
  if (!root) throw new VaultError("Unknown folder", "notFound")
  const ids = new Set<string>([root.id])
  if (includeSubfolders) {
    const prefix = `${root.name}/`
    for (const folder of folders) {
      if (folder.name.startsWith(prefix)) ids.add(folder.id)
    }
  }
  return ids
}

function matchesFolderSelection(
  itemFolderId: string | null | undefined,
  folderId: string,
  matchingIds: ReadonlySet<string> | null,
): boolean {
  if (folderId === "all") return true
  if (folderId === "none") return !itemFolderId
  return Boolean(itemFolderId && matchingIds?.has(itemFolderId))
}

/** The target vault's folders matched to source folders by name; a missing one is created on first use. */
class TargetFolders {
  private readonly sourceNames: Map<string, string>
  private readonly targetIdsByName: Map<string, string>

  constructor(
    private readonly provider: VaultProvider,
    private readonly vaultId: string,
    sourceFolders: readonly Folder[],
    targetFolders: readonly Folder[],
  ) {
    this.sourceNames = new Map(
      sourceFolders.map((folder) => [folder.id, folder.name]),
    )
    this.targetIdsByName = new Map(
      targetFolders.map((folder) => [folder.name, folder.id]),
    )
  }

  /** The target folder for an item filed in `sourceFolderId`; null for an unfiled item. */
  async folderFor(
    sourceFolderId: string | null | undefined,
  ): Promise<string | null> {
    if (!sourceFolderId) return null
    const name = this.sourceNames.get(sourceFolderId)
    if (!name) return null
    const existingId = this.targetIdsByName.get(name)
    if (existingId) return existingId
    if (!this.provider.createFolder) return null
    const created = await this.provider.createFolder(this.vaultId, name)
    this.targetIdsByName.set(name, created.id)
    return created.id
  }
}

/** One batch migration between two vaults and the counts it reports. */
interface Batch {
  targetSteps: VaultSteps
  parentId?: number
  source: VaultProvider
  sourceVaultId: string
  target: VaultProvider
  targetVaultId: string
  conflict: BatchConflictMode
  move: boolean
  folders: TargetFolders
  result: BatchTransferResult
  /** Names this run; each item's attempt to be stored is the run's and the item's ID. */
  runId: string
}

/** The attempt to store the item, so a try whose reply was lost stores no second copy. */
const attemptOf = (batch: Batch, itemId: string) => `${batch.runId}:${itemId}`

const normalizedName = (name: string) => name.trim().toLowerCase()

/** The target's login with the summary's name, user name and site, when its password is the same too. */
async function sameLoginByName(
  batch: Batch,
  summary: LoginSummary,
  password: string,
): Promise<ExistingLogin | null> {
  const { target, targetVaultId } = batch
  if (!target.allItems) return null
  const { logins } = await target.allItems(targetVaultId, batch.parentId)
  const candidates = logins.filter(
    (candidate) =>
      normalizedName(candidate.title) === normalizedName(summary.title) &&
      candidate.username === summary.username &&
      candidate.host === summary.host,
  )
  for (const candidate of candidates) {
    const credential = await batch.targetSteps.readCredential(
      candidate.id,
      null,
    )
    if (credential.password === password)
      return { loginId: candidate.id, samePassword: true }
  }
  return null
}

/**
 * A failed lookup fails only this item, leaving the source untouched.
 * `findExisting` needs a site and a user name, so a login without either
 * is matched by its name, user name, site and password.
 */
function existingLoginOf(
  batch: Batch,
  summary: LoginSummary,
  login: FullLogin,
  lookupUrl: URL | null,
): Promise<ExistingLogin | null> {
  return lookupUrl && login.username
    ? batch.target.findExisting(
        batch.targetVaultId,
        lookupUrl,
        login.username,
        login.password,
      )
    : sameLoginByName(batch, summary, login.password)
}

/**
 * Puts the original of an item the target took in the trash when the batch moves. One that
 * cannot be trashed stays as it was and counts as kept, as the item itself went through.
 */
async function trashMovedOriginal(
  batch: Batch,
  itemId: string,
  editable: boolean,
): Promise<void> {
  const { source, result } = batch
  if (!batch.move || !editable || !source.remove) return
  try {
    await source.remove(batch.sourceVaultId, itemId)
    result.moved++
  } catch {
    result.kept = (result.kept ?? 0) + 1
  }
}

async function transferOneLogin(
  batch: Batch,
  summary: LoginSummary,
): Promise<void> {
  const { source, target, result } = batch
  const read = await readFullLogin(
    source,
    batch.sourceVaultId,
    summary.id,
    batch.parentId,
  )
  if (read.withheld || read.hasAttachments) {
    result.skipped++
    return
  }
  const login = read.item
  const lookupUrl = primaryUrlOf(login.uris.map((website) => website.uri))
  const existing = await existingLoginOf(batch, summary, login, lookupUrl)
  if (existing && batch.conflict === "skip") {
    result.skipped++
    return
  }

  const targetFolderId = await batch.folders.folderFor(
    summary.grouping?.folderId,
  )
  const newLogin = loginCopyOf(login, {
    url: lookupUrl,
    folderId: targetFolderId,
    keepsPasskeys: target.traits.keepsPasskeys,
  })

  const updatesExisting =
    existing !== null &&
    batch.conflict === "update" &&
    existing.editable !== false
  if (updatesExisting) {
    await batch.targetSteps.updateLogin(existing.loginId, newLogin)
    result.updated++
    // Only trash the source when a full copy was created; password-only updates keep source metadata safe.
    return
  }
  await batch.targetSteps.saveLogin(newLogin, attemptOf(batch, summary.id))
  result.created++
  await trashMovedOriginal(batch, summary.id, read.editable)
}

async function transferOneNote(
  batch: Batch,
  summary: NoteSummary,
  existingNoteNames: Set<string>,
): Promise<void> {
  const { source, target, result } = batch
  if (!target.saveNote)
    throw new VaultError("This vault does not keep secure notes", "unsupported")
  const read = await readFullNote(source, batch.sourceVaultId, summary.id)
  if (read.withheld || read.hasAttachments) {
    result.skipped++
    return
  }
  const noteName = `${read.item.record?.kind ?? "note"}:${normalizedName(read.item.name)}`
  if (batch.conflict === "skip" && existingNoteNames.has(noteName)) {
    result.skipped++
    return
  }
  const targetFolderId = await batch.folders.folderFor(
    summary.grouping?.folderId,
  )
  await target.saveNote(
    batch.targetVaultId,
    { ...read.item, folderId: targetFolderId },
    attemptOf(batch, summary.id),
    ...parentArg(batch.parentId),
  )
  existingNoteNames.add(noteName)
  result.created++
  await trashMovedOriginal(batch, summary.id, read.editable)
}

/** Transfers each login on its own; one that fails is counted and the rest go on. */
async function transferLoginBatch(
  batch: Batch,
  logins: readonly LoginSummary[],
): Promise<void> {
  for (const summary of logins) {
    try {
      await transferOneLogin(batch, summary)
    } catch {
      batch.result.failed++
    }
  }
}

/** The names of the target vault's notes, as a `skip` batch compares them. */
async function targetNoteNames(
  target: VaultProvider,
  targetVaultId: string,
  parentId?: number,
): Promise<Set<string>> {
  const targetContents = target.allItems
    ? await target.allItems(targetVaultId, parentId)
    : null
  return new Set(
    (targetContents?.notes ?? []).map(
      (note) => `${note.recordKind ?? "note"}:${normalizedName(note.name)}`,
    ),
  )
}

/** Transfers each note on its own; with `skip`, a note named like one in the target stays out. */
async function transferNoteBatch(
  batch: Batch,
  notes: readonly NoteSummary[],
  existingNoteNames: Set<string>,
): Promise<void> {
  if (!batch.source.note) return
  for (const summary of notes) {
    try {
      await transferOneNote(batch, summary, existingNoteNames)
    } catch {
      batch.result.failed++
    }
  }
}

/**
 * Batch copies or moves logins (including passkeys) and secure notes from one unlocked Bitwarden
 * vault to another, recreating matching folders by name in the destination vault.
 */
export async function batchTransferVault(
  providers: Providers,
  input: BatchTransferInput,
  parentId?: number,
): Promise<BatchTransferResult> {
  const { sourceVaultId, targetVaultId, folderId, includeSubfolders } = input
  if (sourceVaultId === targetVaultId) {
    throw new VaultError(
      "Choose a different vault as the destination",
      "invalidInput",
    )
  }

  const source = providers.providerOf(sourceVaultId)
  const target = providers.providerOf(targetVaultId)
  const { traits } = target
  const targetKeepsEverything =
    traits.keepsLoginDetails &&
    traits.keepsPasskeys &&
    !traits.replacesExisting &&
    Boolean(target.saveNote)
  if (!source.allItems || !source.editable || !targetKeepsEverything) {
    throw new VaultError(
      "Batch migration is supported between unlocked Bitwarden vaults only",
      "unsupported",
    )
  }

  // Another device may have changed either vault since the last sync, and a `skip` run compares
  // against the target. A refresh that fails leaves the run to the items as last synced.
  await Promise.allSettled([
    source.refresh?.(sourceVaultId),
    target.refresh?.(targetVaultId),
  ])
  const sourceContents = await source.allItems(sourceVaultId, parentId)
  const sourceFolders = sourceContents.groups?.folders ?? []
  const matchingFolderIds = selectedFolderIds(
    sourceFolders,
    folderId,
    includeSubfolders,
  )
  const isSelected = (item: LoginSummary | NoteSummary) =>
    matchesFolderSelection(item.grouping?.folderId, folderId, matchingFolderIds)

  const batch: Batch = {
    parentId,
    targetSteps: new VaultSteps(target, targetVaultId, parentId),
    source,
    sourceVaultId,
    target,
    targetVaultId,
    conflict: input.conflict,
    move: input.move,
    folders: new TargetFolders(
      target,
      targetVaultId,
      sourceFolders,
      target.folders ? await target.folders(targetVaultId) : [],
    ),
    result: {
      created: 0,
      updated: 0,
      skipped: 0,
      moved: 0,
      kept: 0,
      failed: 0,
    },
    runId: crypto.randomUUID(),
  }
  // Read before any item is transferred: a read that fails afterwards would report the whole
  // batch as failed although its logins are already in the target.
  const existingNoteNames = await targetNoteNames(
    target,
    targetVaultId,
    parentId,
  )
  await transferLoginBatch(batch, sourceContents.logins.filter(isSelected))
  await transferNoteBatch(
    batch,
    sourceContents.notes.filter(isSelected),
    existingNoteNames,
  )
  return batch.result
}
