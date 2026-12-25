<template>
  <div class="m-tiles">
    <router-link
      v-for="(item, index) in items"
      :key="item.label"
      :to="item.to"
      @click="$emit('pick', item)"
    >
      <span :class="'m-color-' + (index % 4)"
        ><component :is="item.icon" /></span
      >{{ item.label }}
    </router-link>
  </div>
</template>
<script setup>
defineProps({ items: { type: Array, required: true } });
defineEmits(["pick"]);
</script>
<style scoped>
.m-tiles {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px 4px;
  background: var(--bg-primary);
  padding: 14px 6px;
  border-radius: 16px;
}
.m-tiles a {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  text-align: center;
  color: var(--text-primary);
  font-size: 12px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.m-tiles span {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: 12px;
}
.m-tiles svg {
  width: 22px;
}
.m-color-0 {
  background: #dceaff;
  color: #185bd0;
}
.m-color-1 {
  background: #e0f2ff;
  color: #096aa6;
}
.m-color-2 {
  background: #fff1d8;
  color: #a95e0c;
}
.m-color-3 {
  background: #eee8ff;
  color: #7453ae;
}
</style>
