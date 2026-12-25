<template>
  <div class="duel-board" ref="capture">
    <div v-if="planned" class="progress" role="status">
      <strong>{{ state }}</strong
      ><span>有效 {{ stats.valid }} · 异常 {{ stats.errors }}</span
      ><b>{{ rows.length }} / {{ planned }}</b>
      <div><i :style="{ width: (rows.length / planned) * 100 + '%' }" /></div>
    </div>
    <div class="sides">
      <DuelSide :role="mine" @hero="showHero" @player="profile = mine" />
      <b class="vs">VS</b>
      <DuelSide
        opponent
        :role="rival"
        @hero="showHero"
        @player="profile = rival"
      />
    </div>
    <div class="totals">
      <div>
        我方获胜<b>{{ stats.left.wins }} <small>次</small></b
        ><span>无减员 {{ stats.left.intact ?? "—" }}</span>
      </div>
      <div>
        胜率<b>{{ stats.rate == null ? "—" : stats.rate + "%" }}</b
        ><span>平局 {{ stats.draws }}</span>
      </div>
      <div>
        对手获胜<b>{{ stats.right.wins }} <small>次</small></b
        ><span>无减员 {{ stats.right.intact ?? "—" }}</span>
      </div>
      <div class="average">
        <b>{{ stats.left.average ?? "—" }}</b
        >获胜平均回合<b>{{ stats.right.average ?? "—" }}</b>
      </div>
    </div>
    <details v-if="rows.length" class="record">
      <summary>逐场战绩 · {{ rows.length }} 场</summary>
      <div class="record-head">
        掉将场次占比　我方 {{ percentage(stats.left.casualties) }} · 对手
        {{ percentage(stats.right.casualties) }}
      </div>
      <div v-for="(row, i) in rows" :key="i" class="round">
        <span>第 {{ i + 1 }} 场</span
        ><strong :class="row.outcome">{{ labels[row.outcome] }}</strong>
        <span>掉将 {{ row.left ?? "—" }} : {{ row.right ?? "—" }}</span
        ><span>{{ row.rounds ?? "—" }} 回合</span>
      </div>
    </details>
  </div>
  <div v-if="rival" class="actions">
    <PlayerId :role-id="rival.id" />
    <button @click="profile = rival">名片</button>
    <button :disabled="busy || exporting" @click="save">
      {{ exporting ? "导出中" : "导出图片" }}
    </button>
  </div>
  <p v-if="rival" class="tip">点击头像查看名片，点击武将查看装备与鱼灵</p>
  <n-modal
    v-model:show="showProfile"
    preset="card"
    title="角色名片"
    :style="{ width: '450px' }"
  >
    <div v-if="profile" class="profile">
      <strong
        >{{ profile.name }}　{{ profile.serverName }}
        {{ profile.legacy }}</strong
      >
      <PlayerId :role-id="profile.id" />
      <div>
        战力 {{ profile.power }} · 红淬 {{ profile.red ?? "—" }} · 开孔
        {{ formatHoleCount(profile.hole, profile.reliable) }}
      </div>
      <div v-if="profile.weapon">玩具 · {{ profile.weapon }}</div>
      <PetBadge v-if="profile.pet" :pet="profile.pet" />
      <div>俱乐部 · {{ profile.club || "—" }}</div>
      <div>
        历史最高战力 {{ profile.clubPower }} · 当前红数
        {{ profile.clubRed ?? "—" }}
      </div>
      <HeroLineupList
        :heroes="profile.heroList"
        show-hole
        :reliable="profile.reliable"
        @select="showHero"
      />
    </div>
  </n-modal>
  <DuelHero v-model="heroOpen" :hero="hero" />
</template>
<script setup>
import { ref, computed, watch } from "vue";
import { useMessage } from "naive-ui";
import { summarizeBattles } from "@/utils/duelStats";
import { formatHoleCount } from "@/utils/equipmentStats";
import { downloadCanvasAsImage } from "@/utils/imageExport";
import DuelSide from "@/components/Common/DuelSide.vue";
import DuelHero from "@/components/Common/DuelHero.vue";
import HeroLineupList from "@/components/Common/HeroLineupList.vue";
import PlayerId from "@/components/Common/PlayerId.vue";
import PetBadge from "@/components/Common/PetBadge.vue";
const props = defineProps({
  mine: Object,
  rival: Object,
  rows: Array,
  planned: Number,
  state: String,
  busy: Boolean,
});
const labels = { win: "胜", loss: "负", draw: "平", error: "异常" };
const stats = computed(() => summarizeBattles(props.rows));
const percentage = (n) => (n == null ? "—" : n + "%");
const profile = ref(null),
  hero = ref(null),
  heroOpen = ref(false),
  capture = ref(null),
  exporting = ref(false);
const message = useMessage();
const showProfile = computed({
  get: () => !!profile.value,
  set: (value) => {
    if (!value) profile.value = null;
  },
});
function showHero(item) {
  hero.value = item;
  heroOpen.value = true;
}
watch(
  () => [props.rival?.id, props.mine?.id],
  () => {
    profile.value = null;
    heroOpen.value = false;
  },
);
async function save() {
  exporting.value = true;
  try {
    const { default: html2canvas } = await import("html2canvas");
    const image = await html2canvas(capture.value, {
      scale: 2,
      useCORS: true,
      logging: false,
      onclone: (_, clone) => {
        const list = clone.querySelector("details");
        if (list) list.open = true;
      },
    });
    await downloadCanvasAsImage(image, "切磋结果.png");
  } catch {
    message.error("图片导出失败，请重试");
  } finally {
    exporting.value = false;
  }
}
</script>
<style scoped lang="scss">
.duel-board {
  color: var(--text-primary);
  background: var(--bg-primary);
  padding: 6px 0;
  --blue: var(--m-accent, #2066d2);
  --red: #db485a;
  --line: var(--border-light, #dde4f1);
}
.progress {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 12px;
  padding: 6px 0;
}
.progress strong,
.win {
  color: var(--blue);
}
.progress span,
.tip,
.record-head {
  color: var(--text-secondary);
}
.progress div {
  width: 100%;
  background: var(--line);
  border-radius: 8px;
  overflow: hidden;
}
.progress i {
  display: block;
  background: var(--blue);
  height: 4px;
  transition: width 0.2s;
}
.sides {
  position: relative;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  padding-bottom: 14px;
}
.sides:before {
  content: "";
  position: absolute;
  left: 50%;
  top: 4%;
  bottom: 5%;
  width: 1px;
  background: var(--line);
}
.vs {
  position: absolute;
  left: 50%;
  top: 38%;
  transform: translate(-50%, -50%);
  font: bold italic 20px/1.8 sans-serif;
  letter-spacing: -1px;
  color: #e18a22;
  background: var(--bg-primary);
  padding: 0 3px;
}
.totals {
  border-radius: 12px;
  background: var(--m-canvas, var(--bg-secondary));
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  padding: 12px 0 8px;
  text-align: center;
  font-size: 12px;
}
.totals > div:not(.average) {
  display: grid;
  gap: 4px;
}
.totals > div:nth-child(2) {
  border-inline: 1px solid var(--line);
}
.totals b {
  font-size: clamp(22px, 6vw, 32px);
  color: var(--blue);
  line-height: 1.35;
}
.totals small {
  font-size: 11px;
  font-weight: 400;
}
.totals > div:nth-child(3) b,
.loss,
.error {
  color: var(--red);
}
.totals span {
  color: var(--text-secondary);
  font-size: 11px;
}
.average {
  display: grid;
  grid-template-columns: 1fr 1.2fr 1fr;
  align-items: center;
  grid-column: 1/-1;
  border-top: 1px solid var(--line);
  padding-top: 7px;
  margin-top: 9px;
  color: var(--text-secondary);
}
.average b {
  font-size: 14px;
  color: var(--text-primary);
}
.actions,
.round {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 12px;
  justify-content: space-between;
}
.actions button {
  font-size: 13px;
  color: var(--m-accent, #2166d5);
  background: none;
  border: none;
  padding: 0 3px;
  min-height: 42px;
  cursor: pointer;
}
.tip {
  font-size: 11px;
  text-align: center;
  margin: 2px 0 6px;
}
summary {
  cursor: pointer;
  line-height: 42px;
  font-size: 13px;
  font-weight: 600;
}
.round,
.record-head {
  border-top: 1px solid var(--line);
  padding: 8px 0;
  font-size: 12px;
}
.profile {
  display: grid;
  gap: 10px;
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 14px;
}
</style>
