<script setup lang="ts">
import ArchivePanel from '../components/ArchivePanel.vue'
import SectionHead from '../components/SectionHead.vue'
</script>

<template>
  <main>
    <SectionHead title="课堂档案" hint="教师把读数、演算和签发凭证导出成档案带回；办公室工作台导入后补齐本机缺失记录，并继续复核。" />
    <ArchivePanel />
    <section class="panel archive-flow">
      <h2>档案往返流程</h2>
      <ol class="inline-list">
        <li>课堂机：完成读数录入、演算与复核签发后，在本页勾选三类记录并「导出课堂档案」，下载 JSON 文件。</li>
        <li>携带方式：档案可以一次带回，也可以分几次、只带其中一部分；每一份都是独立 JSON，重复内容会自动去重。</li>
        <li>办公室机：打开本页或「教学复盘」页，选择档案文件导入；缺失的读数、演算和凭证按原标识补齐。</li>
        <li>核对与保护：本机已签发凭证始终关联当初的演算快照，档案中的同名内容只跳过、不替换；中断后重新选择同一档案即可续导。</li>
      </ol>
      <RouterLink class="app-link" to="/handoff">前往教学复盘核对签发凭证</RouterLink>
    </section>
  </main>
</template>
