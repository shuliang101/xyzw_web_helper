<template>
  <section class="m-report">
    <div class="m-report-top">
      <div v-if="battle" class="sides">
        <button
          v-for="side in ['ownClub', 'opponentClub']"
          :key="side"
          :class="{ selected: active === side }"
          @click="active = side"
        >
          {{ side === "ownClub" ? "我方" : "对手" }} · {{ battle[side].name }}
        </button>
      </div>
      <strong>{{ title }}</strong>
      <div class="numbers">
        <span v-for="(name, key) in labels" :key="key"
          >{{ battle && key === "fourth" ? "最高连杀" : name
          }}<b>{{
            battle && key === "fourth"
              ? Math.max(0, ...rows.map((row) => row.fourth))
              : rows.reduce((sum, row) => sum + row[key], 0)
          }}</b></span
        >
      </div>
    </div>
    <div class="m-heading">
      <strong>成员战绩 · {{ rows.length }} 人</strong>
      <select v-model="sort" aria-label="排序方式">
        <option v-for="(name, key) in labels" :key="key" :value="key">
          {{ name }}优先
        </option>
      </select>
    </div>
    <article v-for="(row, index) in ranked" :key="row.id ?? index">
      <div class="name">
        <b>{{ index + 1 }}</b
        ><img :src="row.avatar || '/icons/logo.png'" alt="" loading="lazy" />{{
          row.name
        }}
      </div>
      <div class="numbers">
        <span v-for="(name, key) in labels" :key="key"
          >{{ name }} <b>{{ row[key] }}</b></span
        >
      </div>
    </article>
    <h4>完整战报</h4>
  </section>
</template>
<script setup>
import { ref, computed } from "vue";
const props = defineProps({ battle: Object, members: Array, title: String });
const sort = ref("kills"),
  active = ref("ownClub");
const labels = computed(() =>
  props.battle
    ? { kills: "击杀", deaths: "复活", extra: "抢船", fourth: "连杀" }
    : { kills: "击杀", deaths: "死亡", extra: "攻城", fourth: "复活丹" },
);
const rows = computed(() =>
  (props.battle?.[active.value]?.killRank || props.members || []).map((m) => {
    const info = m.roleInfo || m;
    return {
      name: info.name,
      avatar: info.headImg,
      id: info.roleId,
      kills: Number(m.totalWinCnt ?? m.winCnt ?? m.killCnt ?? 0),
      deaths: Number(m.totalLoseCnt ?? m.loseCnt ?? m.reviveCnt ?? 0),
      extra: Number(m.totalBuildingCnt ?? m.buildingCnt ?? m.carCnt ?? 0),
      fourth: props.battle
        ? Number(m.mCKCnt ?? 0)
        : Number(m.totalResurrection ?? Math.max(0, (m.loseCnt || 0) - 6)),
    };
  }),
);
const ranked = computed(() =>
  [...rows.value].sort((a, b) => b[sort.value] - a[sort.value]),
);
</script>
<style scoped>
.m-report {
  padding: 8px 0;
  text-align: left;
  color: var(--text-primary);
}
.m-report-top,
article {
  background: var(--bg-primary);
  border-radius: 14px;
  padding: 14px;
  margin-bottom: 8px;
  border: 1px solid var(--border-light);
}
.m-report-top {
  background: var(--m-banner);
  color: white;
}
.numbers,
.name,
.m-heading,
.sides {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 13px;
}
.name {
  justify-content: flex-start;
  font-weight: 600;
  overflow-wrap: anywhere;
  font-size: 15px;
}
.name img {
  width: 32px;
  height: 32px;
  object-fit: cover;
  border-radius: 10px;
}
.numbers {
  margin-top: 10px;
  font-size: 12px;
}
.numbers b {
  display: block;
  font-size: 16px;
}
.sides {
  margin-bottom: 12px;
}
button,
select {
  min-height: 44px;
  border: 0;
  color: inherit;
  background: #ffffff12;
  font: inherit;
  padding: 6px;
  border-radius: 10px;
}
button {
  flex: 1;
  overflow-wrap: anywhere;
}
.selected {
  background: #ffffff38;
}
select {
  background: var(--bg-primary);
}
.m-heading {
  padding: 4px 0 10px;
}
</style>
