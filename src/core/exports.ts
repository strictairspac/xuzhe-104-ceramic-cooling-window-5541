import type { Handoff, Snapshot } from './types'
import type { ClassroomArchive } from './archive'
import { meta } from './workspace'

function downloadJson(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }))
  const anchor = Object.assign(document.createElement('a'), {
    href: url,
    download: filename,
  })
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function exportHandoff(run: Snapshot, handoff?: Handoff) {
  const text = JSON.stringify({ workspace: meta.title, run, handoff: handoff ?? null }, null, 2)
  downloadJson(meta.slug + '-' + run.id.slice(0, 8) + '.json', text)
}

/** 下载完整课堂档案（读数、演算、签发凭证）。 */
export function exportArchiveFile(archive: ClassroomArchive) {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')
  downloadJson(meta.slug + '-classroom-archive-' + stamp + '.json', JSON.stringify(archive, null, 2))
}
