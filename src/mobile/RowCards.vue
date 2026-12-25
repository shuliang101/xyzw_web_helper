<template>
  <section class="m-rows">
    <template
      v-for="(row, index) in rows"
      :key="[row.id ?? row.roleId, row.slot, row.mirror, index].join(':')"
    >
      <h4 v-if="row.__isGroupHeader">
        {{ row.alliance }} · {{ row.count }} 家 · 平均 {{ row.avgRedQuench }} 红
      </h4>
      <small v-else-if="row.__isFetchTimeFooter">{{ row.fetchTimeText }}</small>
      <article v-else>
        <div class="m-row-top">
          <template v-for="col in top" :key="col.key">
            <div>
              <small v-if="!['headImg', 'name'].includes(col.key)">{{
                col.title
              }}</small>
              <Cell :col="col" :row="row" :index="index" />
            </div>
          </template>
        </div>
        <details v-if="extra.length">
          <summary>查看详情</summary>
          <div class="m-extra" v-for="col in extra" :key="col.key">
            <small>{{
              typeof col.title === "string" ? col.title : "其他"
            }}</small>
            <div><Cell :col="col" :row="row" :index="index" /></div>
          </div>
        </details>
      </article>
    </template>
    <n-empty v-if="!rows.length" description="暂无数据" />
  </section>
</template>
<script setup>
import { computed } from "vue";
const props = defineProps({ rows: Array, columns: Array });
const primary = [
  "rank",
  "headImg",
  "name",
  "power",
  "redQuench",
  "score",
  "kill",
  "killCnt",
  "action",
  "actions",
  "campEnabled",
];
const top = computed(() =>
  props.columns.filter((c) => primary.includes(c.key)),
);
const extra = computed(() =>
  props.columns.filter(
    (c) => !primary.includes(c.key) && c.key !== "index" && !c.type,
  ),
);
// Keep the existing row formatting, permission checks and action callbacks.
const Cell = ({ col, row, index }) =>
  col.render ? col.render(row, index) : String(row[col.key] ?? "—");
</script>
<style scoped>
.m-rows {
  display: grid;
  gap: 10px;
  width: 100%;
  grid-template-columns: minmax(0, 1fr);
  text-align: left;
}
article {
  padding: 13px;
  background: var(--bg-primary);
  color: var(--text-primary);
  border: 1px solid var(--border-light);
  border-radius: 15px;
  overflow-wrap: anywhere;
}
.m-row-top,
.m-extra {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.m-row-top > div,
.m-extra > div {
  min-width: 0;
  max-width: 100%;
  overflow-x: auto;
}
.m-extra {
  padding: 7px 0;
  border-top: 1px solid var(--border-light);
}
small {
  display: block;
  font-size: 12px;
  color: var(--text-secondary);
}
summary {
  line-height: 44px;
  color: var(--m-accent);
  cursor: pointer;
  font-size: 13px;
}
</style>
