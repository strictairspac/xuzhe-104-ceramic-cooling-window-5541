import { meta } from './workspace'
import type { Handoff, InputValue, Item, Parameters, Result, Snapshot, State } from './types'

/**
 * 课堂档案（Classroom Archive）
 *
 * 教师在课堂浏览器中把三类记录打包成一个 JSON 档案：
 *   readings     温度读数（Item[]）
 *   calculations 演算快照（Snapshot[]，含当时的参数、输入与结果）
 *   vouchers     签发凭证（Handoff[]，按 runId 关联演算）
 *
 * 档案可以只包含其中一部分（分批带回），导入端按稳定标识做并集合并：
 * 本机已存在的同标识记录保持本机内容，档案中的同名内容只补齐缺失、不覆盖。
 */

export const ARCHIVE_KIND = 'xuzhe-104.classroom-archive'
export const ARCHIVE_FORMAT = 'classroom-archive'
export const ARCHIVE_VERSION = 1

export const ARCHIVE_CATEGORIES = ['readings', 'calculations', 'vouchers'] as const
export type ArchiveCategory = (typeof ARCHIVE_CATEGORIES)[number]

export const CATEGORY_LABELS: Record<ArchiveCategory, string> = {
  readings: '温度读数',
  calculations: '演算',
  vouchers: '签发凭证',
}

export type ArchiveSelection = Record<ArchiveCategory, boolean>

export function allCategoriesSelected(): ArchiveSelection {
  return { readings: true, calculations: true, vouchers: true }
}

export type ClassroomArchive = {
  kind: typeof ARCHIVE_KIND
  format: typeof ARCHIVE_FORMAT
  version: typeof ARCHIVE_VERSION
  /** 本次导出的档案批次标识（同一文件内容的稳定身份另由文本指纹兜底） */
  archiveId: string
  exportedAt: string
  source: { title: string; slug: string }
  counts: Record<ArchiveCategory, number>
  readings: Item[]
  calculations: Snapshot[]
  vouchers: Handoff[]
  note?: string
}

export class ArchiveFormatError extends Error {}
export class ArchiveImportError extends Error {}

export function createId(prefix: string): string {
  const cryptoApi = globalThis.crypto as Crypto | undefined
  if (cryptoApi?.randomUUID) return prefix + '-' + cryptoApi.randomUUID()
  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
}

/** 同步 64 位级内容指纹（cyrb53），用于档案去重台账与断点键。 */
export function fingerprint(text: string): string {
  let h1 = 0xdeadbeef ^ 0
  let h2 = 0x41c6ce57 ^ 0
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0')
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function asText(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value
  if (value === undefined || value === null) return fallback
  return String(value)
}

function deterministicId(prefix: string, entry: unknown): string {
  return 'ext-' + prefix + '-' + fingerprint(JSON.stringify(entry ?? null)).slice(0, 16)
}

function normalizeItem(entry: unknown): Item | null {
  const row = record(entry)
  if (!row) return null
  const rawValues = record(row.values) ?? {}
  const values: Record<string, InputValue> = {}
  for (const [key, value] of Object.entries(rawValues)) {
    values[key] = typeof value === 'number' || typeof value === 'string' ? value : asText(value)
  }
  return {
    id: asText(row.id) || deterministicId('item', entry),
    name: asText(row.name, '未命名读数'),
    group: asText(row.group, '未分组'),
    values,
    note: asText(row.note),
  }
}

function normalizeRun(entry: unknown, fallbackAt: string): Snapshot | null {
  const row = record(entry)
  if (!row) return null
  const result = record(row.result)
  // 演算快照必须自带结果，否则无法作为凭证的核对依据。
  if (!result) return null
  const parameters = record(row.parameters) ?? {}
  const inputs = Array.isArray(row.inputs) ? row.inputs.map(value => asText(value)) : []
  return {
    id: asText(row.id) || deterministicId('run', entry),
    at: asText(row.at) || fallbackAt,
    scenario: asText(row.scenario, '课堂演算'),
    parameters: parameters as Parameters,
    inputs,
    result: result as unknown as Result,
  }
}

function normalizeHandoff(entry: unknown, fallbackAt: string): Handoff | null {
  const row = record(entry)
  if (!row) return null
  const runId = asText(row.runId)
  if (!runId) return null
  return {
    runId,
    at: asText(row.at) || fallbackAt,
    note: asText(row.note, '课堂档案中的签发凭证'),
  }
}

export type ParsedArchive = {
  archive: ClassroomArchive
  invalid: Record<ArchiveCategory, number>
}

/** 解析并校验档案文本；档案可只含三类记录中的任意子集。 */
export function parseArchive(raw: string): ParsedArchive {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    throw new ArchiveFormatError('档案不是有效的 JSON 文件，请选择本系统导出的课堂档案（.json）。')
  }
  const root = record(data)
  if (!root) throw new ArchiveFormatError('档案内容无法识别，请选择课堂档案文件。')

  const nested = record(root.archive) ?? record(root.payload) ?? record(root.data)
  const source = nested ?? root
  const pickArray = (...keys: string[]): unknown[] | undefined => {
    for (const key of keys) {
      const value = source[key]
      if (Array.isArray(value)) return value
    }
    return undefined
  }

  let itemEntries = pickArray('readings', 'items', 'records')
  let runEntries = pickArray('calculations', 'runs', 'analyses', 'snapshots')
  let handoffEntries = pickArray('vouchers', 'handoffs', 'credentials', 'certificates')

  // 兼容旧版单份凭证导出：{ workspace, run, handoff }
  if (!itemEntries && !runEntries && !handoffEntries && record(root.run)) {
    runEntries = [root.run]
    if (root.handoff) handoffEntries = [root.handoff]
  }

  if (!itemEntries && !runEntries && !handoffEntries) {
    throw new ArchiveFormatError('档案中没有找到温度读数、演算或签发凭证记录，无法导入。')
  }

  const exportedAt = asText(root.exportedAt) || asText(source.exportedAt) || new Date().toISOString()
  const invalid: Record<ArchiveCategory, number> = { readings: 0, calculations: 0, vouchers: 0 }

  const readings = (itemEntries ?? [])
    .map(normalizeItem)
    .filter((item): item is Item => {
      if (!item) invalid.readings += 1
      return Boolean(item)
    })
  const calculations = (runEntries ?? [])
    .map(entry => normalizeRun(entry, exportedAt))
    .filter((run): run is Snapshot => {
      if (!run) invalid.calculations += 1
      return Boolean(run)
    })
  const vouchers = (handoffEntries ?? [])
    .map(entry => normalizeHandoff(entry, exportedAt))
    .filter((handoff): handoff is Handoff => {
      if (!handoff) invalid.vouchers += 1
      return Boolean(handoff)
    })

  const sourceInfo = record(root.source)
  const archive: ClassroomArchive = {
    kind: ARCHIVE_KIND,
    format: ARCHIVE_FORMAT,
    version: ARCHIVE_VERSION,
    archiveId: asText(root.archiveId) || fingerprint(raw).slice(0, 20),
    exportedAt,
    source: { title: asText(sourceInfo?.title) || meta.title, slug: asText(sourceInfo?.slug) || meta.slug },
    counts: { readings: readings.length, calculations: calculations.length, vouchers: vouchers.length },
    readings,
    calculations,
    vouchers,
    note: asText(root.note) || undefined,
  }
  return { archive, invalid }
}

/** 从当前工作区状态构建档案；selection 决定打包哪几类记录（支持部分导出）。 */
export function buildArchive(state: State, selection: ArchiveSelection = allCategoriesSelected()): ClassroomArchive {
  return {
    kind: ARCHIVE_KIND,
    format: ARCHIVE_FORMAT,
    version: ARCHIVE_VERSION,
    archiveId: createId('arc'),
    exportedAt: new Date().toISOString(),
    source: { title: meta.title, slug: meta.slug },
    counts: {
      readings: selection.readings ? state.items.length : 0,
      calculations: selection.calculations ? state.runs.length : 0,
      vouchers: selection.vouchers ? state.handoffs.length : 0,
    },
    readings: selection.readings ? structuredClone(state.items) : [],
    calculations: selection.calculations ? structuredClone(state.runs) : [],
    vouchers: selection.vouchers ? structuredClone(state.handoffs) : [],
  }
}

export type CategoryMergeOutcome = {
  /** 合并后的新状态；没有新增时与原状态同一引用。 */
  state: State
  added: string[]
  skipped: string[]
}

/**
 * 合并单个类别。稳定标识已存在于本机时跳过（本机优先，绝不覆盖）：
 *  - readings     以 Item.id 为身份
 *  - calculations 以 Snapshot.id 为身份（凭证核对依据）
 *  - vouchers     以 Handoff.runId 为身份（一份演算至多一份凭证）
 */
export function mergeCategory(
  state: State,
  category: ArchiveCategory,
  entries: Item[] | Snapshot[] | Handoff[],
): CategoryMergeOutcome {
  if (category === 'readings') {
    const incoming = entries as Item[]
    const existing = new Set(state.items.map(item => item.id))
    const added: Item[] = []
    const skipped: string[] = []
    for (const item of incoming) {
      if (existing.has(item.id)) {
        skipped.push(item.id)
        continue
      }
      existing.add(item.id)
      added.push(item)
    }
    return {
      state: added.length ? { ...state, items: [...state.items, ...added] } : state,
      added: added.map(item => item.id),
      skipped,
    }
  }

  if (category === 'calculations') {
    const incoming = entries as Snapshot[]
    const existing = new Set(state.runs.map(run => run.id))
    const added: Snapshot[] = []
    const skipped: string[] = []
    for (const run of incoming) {
      if (existing.has(run.id)) {
        skipped.push(run.id)
        continue
      }
      existing.add(run.id)
      added.push(run)
    }
    return {
      state: added.length ? { ...state, runs: [...state.runs, ...added] } : state,
      added: added.map(run => run.id),
      skipped,
    }
  }

  const incoming = entries as Handoff[]
  const existing = new Set(state.handoffs.map(handoff => handoff.runId))
  const added: Handoff[] = []
  const skipped: string[] = []
  for (const handoff of incoming) {
    if (existing.has(handoff.runId)) {
      skipped.push(handoff.runId)
      continue
    }
    existing.add(handoff.runId)
    added.push(handoff)
  }
  return {
    state: added.length ? { ...state, handoffs: [...state.handoffs, ...added] } : state,
    added: added.map(handoff => handoff.runId),
    skipped,
  }
}

export type ImportProgress = {
  phase: ArchiveCategory | 'parse' | 'done'
  label: string
  done: number
  total: number
}

export type ImportReport = {
  digest: string
  archiveId: string
  fileName: string
  /** 本次导入是否从上次未完成的断点恢复。 */
  resumed: boolean
  invalid: Record<ArchiveCategory, number>
  added: Record<ArchiveCategory, number>
  skipped: Record<ArchiveCategory, number>
  total: Record<ArchiveCategory, number>
  /** 已导入但找不到对应演算快照的凭证数（凭证本身仍保留）。 */
  orphanVouchers: number
  finishedAt: string
}
