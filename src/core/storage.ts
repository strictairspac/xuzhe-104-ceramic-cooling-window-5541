import { meta } from './workspace'
import type { ArchiveCategory } from './archive'
import type { State } from './types'

const key = meta.slug + ':workspace:v1'
const journalKey = meta.slug + ':archive-journal:v1'

export function readState(): State | undefined {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (!data || !Array.isArray(data.items) || !Array.isArray(data.runs) || !Array.isArray(data.handoffs)) return
    if (!['operator', 'reviewer', 'reader'].includes(data.role)) return
    return data
  } catch {
    return undefined
  }
}

export function writeState(state: State) {
  try {
    localStorage.setItem(key, JSON.stringify(state))
    return ''
  } catch {
    return '浏览器无法保存本次更改，请释放存储空间后重试，或先导出交接凭证。'
  }
}

/**
 * 档案导入断点台账：以档案文本指纹为键。
 * running/failed 表示上次导入被中断或失败，再次导入同一档案时据此恢复；
 * done 表示该档案已完整导入（配合按 ID 合并，重复导入不会新增）。
 */
export type ArchiveJournalEntry = {
  digest: string
  archiveId: string
  fileName: string
  status: 'running' | 'done' | 'failed'
  stage: ArchiveCategory | 'parse' | 'done'
  startedAt: string
  updatedAt: string
  resumed: boolean
  added?: Record<ArchiveCategory, number>
  skipped?: Record<ArchiveCategory, number>
  error?: string
}

export type ArchiveJournal = Record<string, ArchiveJournalEntry>

export function readArchiveJournal(): ArchiveJournal {
  try {
    const data = JSON.parse(localStorage.getItem(journalKey) ?? '{}')
    return data && typeof data === 'object' && !Array.isArray(data) ? data as ArchiveJournal : {}
  } catch {
    return {}
  }
}

export function writeArchiveJournal(journal: ArchiveJournal): string {
  try {
    localStorage.setItem(journalKey, JSON.stringify(journal))
    return ''
  } catch {
    return '浏览器无法保存导入进度，请释放存储空间后重试。'
  }
}

/** 只保留最近的若干条台账，避免长期使用后膨胀。 */
export function pruneArchiveJournal(journal: ArchiveJournal, keep = 30): ArchiveJournal {
  const entries = Object.values(journal)
    .sort((first, second) => second.updatedAt.localeCompare(first.updatedAt))
    .slice(0, keep)
  return Object.fromEntries(entries.map(entry => [entry.digest, entry]))
}
