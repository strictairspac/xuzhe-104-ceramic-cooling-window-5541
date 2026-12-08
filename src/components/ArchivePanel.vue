<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { exportArchiveFile } from '../core/exports'
import { workspace, useWorkspace } from '../store'
import { CATEGORY_LABELS, ARCHIVE_CATEGORIES } from '../core/archive'
import type { ArchiveCategory, ImportProgress, ImportReport } from '../core/archive'
import type { ArchiveJournalEntry } from '../core/storage'

const app = useWorkspace()

const selections = ref<Record<ArchiveCategory, boolean>>({ readings: true, calculations: true, vouchers: true })
const exportNotice = ref('')
const exportError = ref('')

const fileInput = ref<HTMLInputElement | null>(null)
const selectedFile = ref<File | null>(null)
const busy = ref(false)
const progress = ref<ImportProgress | null>(null)
const report = ref<ImportReport | null>(null)
const error = ref('')
const pending = ref<ArchiveJournalEntry[]>([])

const canUse = computed(() => app.state.role !== 'reader')
const addedTotal = computed(() => report.value ? report.value.added.readings + report.value.added.calculations + report.value.added.vouchers : 0)
const progressPercent = computed(() => {
  if (!progress.value || progress.value.total <= 0) return 0
  return Math.min(100, Math.round((progress.value.done / progress.value.total) * 100))
})
const stageText = computed(() => {
  const stage = pending.value[0]?.stage
  if (!stage) return ''
  if (stage === 'parse') return '读取档案'
  if (stage === 'done') return '完成'
  return '导入' + CATEGORY_LABELS[stage]
})

function refreshPending() {
  pending.value = workspace.pendingArchiveImports().sort((first, second) => second.updatedAt.localeCompare(first.updatedAt))
}

onMounted(refreshPending)

function doExport() {
  exportError.value = ''
  exportNotice.value = ''
  if (!canUse.value) {
    exportError.value = '当前身份为访客，不能导出课堂档案，请切换到录入员或复核员。'
    return
  }
  const picked = ARCHIVE_CATEGORIES.filter(category => selections.value[category])
  if (!picked.length) {
    exportError.value = '请至少勾选一类要导出的记录（温度读数、演算或签发凭证）。'
    return
  }
  try {
    const archive = workspace.exportArchive({ ...selections.value })
    exportArchiveFile(archive)
    const parts = ARCHIVE_CATEGORIES
      .filter(category => selections.value[category])
      .map(category => CATEGORY_LABELS[category] + ' ' + archive.counts[category] + (category === 'readings' ? ' 条' : ' 份'))
    exportNotice.value = '课堂档案已生成并开始下载（' + parts.join('、') + '）。档案可以分几次带回，也可以只带其中一部分，回到办公室工作台导入即可补齐本机缺失的记录。'
  } catch {
    exportError.value = '课堂档案导出失败，请重试或检查浏览器下载权限。'
  }
}

async function runImport(file: File) {
  if (!canUse.value) {
    error.value = '当前身份为访客，不能导入课堂档案，请切换到录入员或复核员。'
    return
  }
  busy.value = true
  error.value = ''
  report.value = null
  try {
    const raw = await file.text()
    const result = await workspace.importArchiveText(raw, file.name, value => { progress.value = value })
    report.value = result
    progress.value = null
    refreshPending()
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '档案导入中断，请重新选择该档案再次导入以恢复。'
    progress.value = null
    refreshPending()
  } finally {
    busy.value = false
    if (fileInput.value) fileInput.value.value = ''
  }
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  selectedFile.value = file
  void runImport(file)
}

function importSelected() {
  if (selectedFile.value) void runImport(selectedFile.value)
}

function categoryRow(category: ArchiveCategory, unit: string) {
  return {
    label: CATEGORY_LABELS[category],
    unit,
    total: report.value?.total[category] ?? 0,
    added: report.value?.added[category] ?? 0,
    skipped: report.value?.skipped[category] ?? 0,
    invalid: report.value?.invalid[category] ?? 0,
  }
}
const reportRows = computed(() => [
  categoryRow('readings', '条'),
  categoryRow('calculations', '份'),
  categoryRow('vouchers', '份'),
])

const stateCount = computed<Record<ArchiveCategory, number>>(() => ({
  readings: app.state.items.length,
  calculations: app.state.runs.length,
  vouchers: app.state.handoffs.length,
}))
</script>

<template>
  <section class="panel archive-panel" data-testid="archive-panel" aria-labelledby="archive-heading">
    <div class="archive-intro">
      <h2 id="archive-heading">课堂档案</h2>
      <p>把温度读数、演算快照和已签发凭证导出为一个 JSON 档案带回办公室；在本机导入后补齐缺失记录。合并按记录标识进行：<strong>本机已签发的凭证仍按当初的演算依据核对，不会被档案里的同名内容替换</strong>；同一份档案重复导入不会新增记录；导入中断后重新选择同一档案即可恢复。</p>
    </div>

    <p v-if="pending.length" class="archive-resume" role="status" data-testid="archive-resume-hint">
      检测到上次档案「{{ pending[0].fileName || pending[0].archiveId }}」导入未完成（停在{{ stageText }}）。请重新选择同一个档案文件，导入将从断点继续，已经写入的记录不会重复。
    </p>
    <p v-if="!canUse" class="feedback" role="alert">访客身份仅可查看页面内容，不能导出或导入课堂档案，请在右上角切换到录入员或复核员。</p>

    <div class="archive-grid">
      <div class="archive-block">
        <h3>1. 导出档案（课堂机）</h3>
        <fieldset class="archive-checks" :disabled="!canUse">
          <label v-for="category in ARCHIVE_CATEGORIES" :key="category">
            <input v-model="selections[category]" type="checkbox" />
            {{ CATEGORY_LABELS[category] }}
            <small>（{{ stateCount[category] }} {{ category === 'readings' ? '条' : '份' }}）</small>
          </label>
        </fieldset>
        <div class="actions action-row">
          <AppButton primary data-testid="archive-export" :disabled="!canUse" @click="doExport">导出课堂档案</AppButton>
        </div>
        <p v-if="exportNotice" class="archive-notice" role="status" data-testid="archive-export-notice">{{ exportNotice }}</p>
        <p v-if="exportError" class="feedback" role="alert" data-testid="archive-export-error">{{ exportError }}</p>
      </div>

      <div class="archive-block">
        <h3>2. 导入档案（办公室工作台）</h3>
        <label class="field archive-file-field">
          <span>选择课堂档案 JSON 文件</span>
          <input ref="fileInput" type="file" accept="application/json,.json" data-testid="archive-file"
            :disabled="busy || !canUse" @change="onFileChange" />
        </label>
        <div class="actions action-row">
          <AppButton data-testid="archive-import" :disabled="busy || !canUse || !selectedFile" @click="importSelected">
            {{ busy ? '正在导入…' : '导入档案' }}
          </AppButton>
          <small>选择文件后自动开始导入；也可在中断后再次选择同一档案继续。</small>
        </div>

        <div v-if="busy || progress" class="archive-progress" data-testid="archive-progress" role="progressbar"
          :aria-label="progress?.label ?? '导入进度'" :aria-valuenow="progressPercent" aria-valuemin="0" aria-valuemax="100">
          <div class="progress-track"><div class="progress-bar" :style="{ width: progressPercent + '%' }"></div></div>
          <small>{{ progress ? progress.label + (progress.total > 0 ? ` ${progress.done} / ${progress.total}` : '…') : '准备中…' }}</small>
        </div>

        <p v-if="error" class="feedback" role="alert" data-testid="archive-error">{{ error }}</p>

        <div v-if="report" class="archive-report" :class="addedTotal > 0 ? 'is-added' : 'is-duplicate'" role="status" data-testid="archive-report">
          <h4>
            {{ report.resumed ? '中断恢复后导入完成' : '档案导入完成' }}
            <StatusPill :tone="addedTotal > 0 ? 'good' : 'neutral'">{{ addedTotal > 0 ? `新增 ${addedTotal} 条/份` : '未新增记录' }}</StatusPill>
          </h4>
          <table class="archive-report-table">
            <thead><tr><th scope="col">记录类别</th><th scope="col">档案包含</th><th scope="col">本次新增</th><th scope="col">本机已存在·保留本机</th></tr></thead>
            <tbody>
              <tr v-for="row in reportRows" :key="row.label">
                <th scope="row">{{ row.label }}（{{ row.unit }}）</th>
                <td>{{ row.total }}</td>
                <td :data-testid="'archive-added-' + row.label">{{ row.added }}</td>
                <td>{{ row.skipped }}</td>
              </tr>
            </tbody>
          </table>
          <p v-if="addedTotal > 0">已把本机缺失的记录补齐；本机原有记录（含已签发凭证及其演算依据）均保持不变，档案中的同名内容未覆盖任何本机数据。</p>
          <p v-else>档案中的三类记录在本机均已存在，本次没有新增；本机已签发凭证仍可按当初的演算依据核对。重复导入同一份档案不会再产生新记录。</p>
          <p v-if="report.invalid.readings + report.invalid.calculations + report.invalid.vouchers > 0" class="archive-warn">
            另有 {{ report.invalid.readings }} 条读数、{{ report.invalid.calculations }} 份演算、{{ report.invalid.vouchers }} 份凭证格式不完整，已跳过。
          </p>
          <p v-if="report.orphanVouchers > 0" class="archive-warn">
            注意：本机有 {{ report.orphanVouchers }} 份凭证找不到对应的演算快照，凭证内容仍已保留。
          </p>
          <p v-if="report.fileName" class="archive-file-name">档案文件：{{ report.fileName }}</p>
        </div>
      </div>
    </div>
  </section>
</template>
