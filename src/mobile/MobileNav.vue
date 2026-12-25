<template>
  <nav class="m-nav" aria-label="主要功能">
    <button
      v-for="item in links"
      :key="item.label"
      :class="{ chosen: isActive(item) }"
      @click="navigate(item)"
    >
      <component :is="item.icon" />{{ item.label }}
    </button>
  </nav>
  <n-drawer
    v-model:show="open"
    placement="bottom"
    height="88dvh"
    class="m-drawer"
  >
    <n-drawer-content title="全部功能" closable>
      <n-input
        v-model:value="term"
        placeholder="搜索功能、榜单或批量任务"
        clearable
        size="large"
      />
      <template v-for="(items, label) in groups" :key="label">
        <template v-if="items.length"
          ><h3 class="m-heading">{{ label }}</h3>
          <FeatureTiles :items="items" @pick="open = false" />
        </template>
      </template>
      <n-empty
        v-if="!Object.values(groups).some((g) => g.length)"
        description="没有匹配的功能"
        style="margin-top: 30px"
      />
    </n-drawer-content>
  </n-drawer>
</template>
<script setup>
import { ref, computed, watch } from "vue";
import { useRouter, useRoute } from "vue-router";
import { useAuthStore } from "@/stores/auth";
import {
  mainLinks,
  adminLinks,
  allLink,
  carLinks,
  categories,
  searchExtras,
  batchEntries,
} from "./catalog";
import FeatureTiles from "./FeatureTiles.vue";
const route = useRoute(),
  router = useRouter(),
  auth = useAuthStore();
const admin = computed(() => auth.user?.role === "admin");
const links = computed(() => [
  ...(admin.value ? adminLinks : mainLinks),
  allLink,
]);
const open = ref(false),
  term = ref("");
watch(
  () => route.fullPath,
  () => {
    open.value = false;
  },
);
function showAll() {
  term.value = "";
  open.value = true;
}
defineExpose({ showAll });
function navigate(item) {
  if (!item.to) return showAll();
  router.push(item.to);
}
function isActive(item) {
  if (!item.to) return open.value;
  if (open.value || route.path !== item.to.path) return false;
  if (route.name !== "GameFeatures") return true;
  const club = [
    "club",
    "peachGroup",
    "saltFieldGroup",
    "campChallengeGroup",
    "apexChallengeGroup",
  ].includes(route.query.section);
  return club === (item.label === "俱乐部");
}
const groups = computed(() => {
  const q = (term.value ?? "").toLowerCase().trim();
  const data = admin.value
    ? { 管理中心: [...adminLinks, ...carLinks] }
    : {
        常用: mainLinks,
        ...categories,
        赛事详情: searchExtras,
        批量任务: q ? batchEntries : [],
      };
  return Object.fromEntries(
    Object.entries(data).map(([title, items]) => [
      title,
      items.filter((i) =>
        (title + i.label + (i.alias ?? "")).toLowerCase().includes(q),
      ),
    ]),
  );
});
</script>
<style scoped>
.m-nav {
  position: fixed;
  inset: auto 0 0;
  z-index: 120;
  display: flex;
  padding: 4px 4px calc(4px + env(safe-area-inset-bottom));
  background: var(--bg-primary);
  border-top: 1px solid var(--border-light);
  box-shadow: 0 -3px 18px #1129520d;
}
.m-nav button {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  height: 52px;
  color: var(--text-secondary);
  background: none;
  font-size: 11px;
}
.m-nav svg {
  width: 23px;
  height: 23px;
}
.m-nav .chosen {
  color: var(--m-accent);
  font-weight: bold;
}
.m-heading {
  font-size: 15px;
  margin: 20px 0 5px;
}
</style>
