import { readState, writeState, readArchiveJournal, writeArchiveJournal, pruneArchiveJournal } from './storage'
import type { ArchiveJournalEntry } from './storage'
import { fields, seedRecords } from '../domain/records'
import { controls } from '../domain/controls'
import { evaluate } from '../domain/analysis'
import { validateFields } from './validation'
import {
  parseArchive,
  buildArchive,
  mergeCategory,
  fingerprint,
  CATEGORY_LABELS,
  ArchiveImportError,
  allCategoriesSelected,
} from './archive'
import type { ArchiveCategory, ArchiveSelection, ImportProgress, ImportReport, ClassroomArchive } from './archive'
import type { Item, Parameters, Role, Snapshot, State } from './types'

const IMPORT_CHUNK = 40

function yieldToBrowser() {
  return new Promise<void>(resolve => setTimeout(resolve, 0))
}

export function createWorkspace() {
  let current: State = readState() ?? { items: structuredClone(seedRecords), runs: [], handoffs: [], role: 'operator' }
  const observers = new Set<() => void>()

  function commit(next: State) {
    const error = writeState(next)
    if (!error) {
      current = next
      for (const refresh of observers) refresh()
    }
    return error
  }

  return {
    state: () => current,
    subscribe(refresh: () => void) {
      observers.add(refresh)
      return () => { observers.delete(refresh) }
    },
    role(role: Role) { return commit({ ...current, role }) },
    save(source: Item) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      const item = { ...source, name: source.name.trim(), group: source.group.trim(), values: { ...source.values } }
      if (!item.name || !item.group) return '请填写记录名称和分组。'
      const error = validateFields(fields, item.values)
      if (error) return error
      if (!item.id) return commit({ ...current, items: [...current.items, { ...item, id: crypto.randomUUID() }] })
      return commit({ ...current, items: current.items.map(existing => existing.id === item.id ? item : existing) })
    },
    remove(id: string) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      return commit({ ...current, items: current.items.filter(item => item.id !== id) })
    },
    run(parameters: Parameters, scenario: string, selected: string[]) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const items = current.items.filter(item => selected.includes(item.id))
      if (!items.length) return '请至少选择一条记录。'
      const error = validateFields(controls, parameters)
      if (error) return error
      try {
        const run: Snapshot = {
          id: crypto.randomUUID(),
          at: new Date().toISOString(),
          scenario,
          parameters: { ...parameters },
          inputs: items.map(item => item.name + ' · ' + item.id),
          result: evaluate(items, parameters),
        }
        return commit({ ...current, runs: [run, ...current.runs] })
      } catch {
        return '演算未完成，请检查当前输入和参数。'
      }
    },
    sign(runId: string, note: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后签发。'
      if (!note.trim()) return '请填写交接说明。'
      if (!current.runs.some(run => run.id === runId)) return '这份演算记录已经不存在。'
      if (current.handoffs.some(handoff => handoff.runId === runId)) return '这份记录已签发。'
      const handoffs = [{ runId, at: new Date().toISOString(), note: note.trim() }, ...current.handoffs]
      return commit({ ...current, handoffs })
    },
    /** 把当前三类记录打包成课堂档案；selection 可只导出其中一部分。 */
    exportArchive(selection: ArchiveSelection = allCategoriesSelected()): ClassroomArchive {
      return buildArchive(current, selection)
    },
    /**
     * 导入课堂档案。分类别、分块提交并写断点台账：
     *  - 同一档案文本（指纹相同）中断后再次导入，会识别未完成台账并继续；
     *  - 合并按稳定 ID 跳过本机已有记录，本机凭证与其演算依据不会被替换；
     *  - 重复导入同一份档案时所有标识均已存在，三类记录零新增。
     */
    async importArchiveText(
      raw: string,
      fileName = '',
      onProgress?: (progress: ImportProgress) => void,
    ): Promise<ImportReport> {
      if (current.role === 'reader') {
        throw new ArchiveImportError('当前身份为访客，不能导入课堂档案，请切换到录入员或复核员。')
      }

      const parsed = parseArchive(raw)
      const archive = parsed.archive
      const digest = fingerprint(raw)
      const journal = readArchiveJournal()
      const prior = journal[digest]
      const resumed = Boolean(prior && prior.status !== 'done')
      const startedAt = prior?.startedAt ?? new Date().toISOString()

      const entry: ArchiveJournalEntry = {
        digest,
        archiveId: archive.archiveId,
        fileName,
        status: 'running',
        stage: 'parse',
        startedAt,
        updatedAt: new Date().toISOString(),
        resumed,
      }
      journal[digest] = entry
      writeArchiveJournal(journal)
      onProgress?.({ phase: 'parse', label: '正在读取档案', done: 0, total: 0 })

      const added: Record<ArchiveCategory, number> = { readings: 0, calculations: 0, vouchers: 0 }
      const skipped: Record<ArchiveCategory, number> = { readings: 0, calculations: 0, vouchers: 0 }
      const categories: ArchiveCategory[] = ['readings', 'calculations', 'vouchers']

      try {
        for (const category of categories) {
          const entries = archive[category]
          entry.stage = category
          for (let offset = 0; offset < entries.length; offset += IMPORT_CHUNK) {
            const chunk = entries.slice(offset, offset + IMPORT_CHUNK)
            const outcome = mergeCategory(current, category, chunk)
            if (outcome.added.length) {
              const error = commit(outcome.state)
              if (error) throw new ArchiveImportError(error)
            }
            added[category] += outcome.added.length
            skipped[category] += outcome.skipped.length
            entry.updatedAt = new Date().toISOString()
            journal[digest] = { ...entry, added: { ...added }, skipped: { ...skipped } }
            writeArchiveJournal(journal)
            onProgress?.({
              phase: category,
              label: '正在导入' + CATEGORY_LABELS[category],
              done: Math.min(offset + chunk.length, entries.length),
              total: entries.length,
            })
            await yieldToBrowser()
          }
          onProgress?.({ phase: category, label: CATEGORY_LABELS[category], done: entries.length, total: entries.length })
        }

        const orphanVouchers = current.handoffs.filter(
          handoff => !current.runs.some(run => run.id === handoff.runId),
        ).length
        const report: ImportReport = {
          digest,
          archiveId: archive.archiveId,
          fileName,
          resumed,
          invalid: parsed.invalid,
          added,
          skipped,
          total: { ...archive.counts },
          orphanVouchers,
          finishedAt: new Date().toISOString(),
        }
        journal[digest] = {
          ...entry,
          status: 'done',
          stage: 'done',
          updatedAt: new Date().toISOString(),
          added: { ...added },
          skipped: { ...skipped },
        }
        writeArchiveJournal(pruneArchiveJournal(journal))
        onProgress?.({ phase: 'done', label: '导入完成', done: 1, total: 1 })
        return report
      } catch (error) {
        journal[digest] = {
          ...entry,
          status: 'failed',
          updatedAt: new Date().toISOString(),
          error: error instanceof Error ? error.message : String(error),
        }
        writeArchiveJournal(journal)
        throw error
      }
    },
    /** 查看是否存在未完成的导入台账（页面刷新后提示重新选择同一档案）。 */
    pendingArchiveImports() {
      return Object.values(readArchiveJournal()).filter(entry => entry.status !== 'done')
    },
  }
}

export const workspace = createWorkspace()
