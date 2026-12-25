<template>
  <span v-if="id" class="player-id">
    <span class="number">ID: {{ id }}</span>
    <button type="button" data-html2canvas-ignore @click.stop="copy">复制 ID</button>
  </span>
</template>

<script setup>
import { computed } from 'vue'
import { useMessage } from 'naive-ui'
import { copyToClipboard } from '@/utils/clubBattleUtils'

const props = defineProps({ roleId: [Number, String] })
const id = computed(() => String(props.roleId ?? '').trim())
const message = useMessage()

async function copy() {
  const value = id.value
  if (!value) return
  try {
    await copyToClipboard(value)
    message.success('已复制角色 ID ' + value)
  } catch {
    message.warning('复制失败，请手动选中角色 ID 复制')
  }
}
</script>

<style scoped>
.player-id {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  max-width: 100%;
  gap: 6px;
  font-size: 13px;
}
.number {
  overflow-wrap: anywhere;
  user-select: text;
  -webkit-user-select: text;
}
button {
  min-height: 36px;
  padding: 0 9px;
  background: var(--m-canvas, var(--bg-secondary));
  color: var(--m-accent, var(--primary-color));
  border: 0;
  border-radius: 9px;
  font-size: 13px;
  cursor: pointer;
}
@media (max-width: 768px) {
  button { min-height: 42px; }
}
</style>
