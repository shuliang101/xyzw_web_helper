<template>
  <section class="m-peach" data-html2canvas-ignore>
    <div class="m-filters">
      <select v-model="formation" aria-label="筛选阵容" :disabled="running">
        <option value="">全部阵容</option>
        <option v-for="name in formations" :key="name">{{ name }}</option>
      </select>
      <select v-model="order" aria-label="排序" :disabled="running">
        <option value="power">战力优先</option>
        <option value="winRate">胜率优先</option>
        <option value="redQuench">红淬优先</option>
      </select>
    </div>
    <article v-for="member in visible" :key="member.id">
      <div class="m-player">
        <img :src="member.headImg || '/icons/logo.png'" alt="" />
        <div>
          <strong>{{ member.name }}</strong
          ><small
            >红淬 {{ member.redQuench }} ·
            {{ member.lineupType || "未知阵容" }}</small
          >
        </div>
        <b>{{ formatPower(member.power) }}</b>
      </div>
      <div class="m-heroes">
        <div v-for="hero in member.heroList" :key="hero.heroId">
          <img
            :src="HERO_DICT[hero.heroId]?.avatar || '/icons/logo.png'"
            alt=""
            loading="lazy"
          />
          {{ hero.heroName }}
        </div>
      </div>
      <div class="m-player">
        <template v-if="results[member.id]?.status === 'done'">
          <div
            v-for="(label, key) in { winRate: '胜率', fullWinRate: '满编' }"
            :key="key"
            class="m-rate"
          >
            {{ label }} <b>{{ results[member.id][key] }}%</b>
            <div><i :style="{ width: results[member.id][key] + '%' }" /></div>
          </div>
        </template>
        <small v-else>{{ status(results[member.id]) }}</small>
        <button @click="$emit('detail', member.id)">详情与切磋 ›</button>
      </div>
    </article>
    <div class="m-batch-bar">
      <div>
        <b>{{ running ? "切磋中" : "已选 " + visible.length + " 名对手" }}</b>
        <small
          >每人 {{ rounds }} 场 · 共 {{ visible.length * rounds }} 场</small
        >
      </div>
      <n-button v-if="running" type="error" @click="$emit('stop')"
        >停止切磋</n-button
      >
      <n-button
        v-else
        type="primary"
        :disabled="!visible.length"
        @click="$emit('start', visible)"
        >一键切磋</n-button
      >
    </div>
  </section>
</template>
<script setup>
import { computed, ref } from "vue";
import { HERO_DICT } from "@/utils/HeroList";
const props = defineProps({
  members: Array,
  results: Object,
  running: Boolean,
  rounds: Number,
  formatPower: Function,
});
defineEmits(["detail", "start", "stop"]);
const formation = ref(""),
  order = ref("power");
const formations = computed(() => [
  ...new Set(props.members.map((m) => m.lineupType).filter(Boolean)),
]);
const visible = computed(() => {
  const metric = (m) =>
    order.value === "winRate"
      ? (props.results[m.id]?.winRate ?? -1)
      : m[order.value];
  return props.members
    .filter((m) => !formation.value || formation.value === m.lineupType)
    .sort((a, b) => metric(b) - metric(a));
});
function status(s) {
  if (!s) return "尚未切磋";
  if (s.status === "fighting")
    return "战斗中 " + s.completed + "/" + props.rounds;
  return {
    pending: "等待中",
    timeout: "超时异常",
    invalid: "战绩数据异常",
    stopped: "已停止",
  }[s.status];
}
</script>
<style scoped>
.m-peach {
  padding-bottom: 80px;
}
.m-filters,
.m-player,
.m-heroes {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
select,
.m-player button {
  min-height: 44px;
  max-width: 49%;
  border: none;
  border-radius: 10px;
  color: var(--m-accent);
  background: var(--bg-secondary);
  font: inherit;
  padding: 0 8px;
}
article {
  padding: 14px;
  border-radius: 16px;
  border: 1px solid var(--border-light);
  margin-top: 10px;
  background: var(--bg-primary);
  color: var(--text-primary);
}
.m-player > div {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.m-player img {
  height: 41px;
  width: 41px;
  object-fit: cover;
  border-radius: 12px;
}
strong,
.m-player > b {
  font-size: 16px;
}
small {
  display: block;
  color: var(--text-secondary);
  font-size: 12px;
}
.m-heroes {
  margin: 14px 0;
  text-align: center;
  font-size: 11px;
  gap: 4px;
}
.m-heroes > div {
  width: 19%;
}
.m-heroes img {
  width: 100%;
  max-width: 51px;
  display: block;
  margin: 0 auto 5px;
  border-radius: 11px;
  background: #ffead1;
}
.m-heroes > div:nth-child(even) img {
  background: #dfeafa;
}
.m-player:last-child {
  border-top: 1px solid var(--border-light);
  padding-top: 10px;
  font-size: 12px;
}
.m-rate b {
  color: var(--m-accent);
  float: right;
}
.m-rate div {
  clear: both;
  height: 5px;
  background: var(--bg-tertiary);
  border-radius: 5px;
  overflow: hidden;
}
.m-rate i {
  display: block;
  height: 100%;
  background: var(--m-accent);
}
.m-rate + .m-rate i {
  background: #dca348;
}
</style>
