<template>
  <section class="m-home">
    <div class="m-hero">
      <div class="who">
        <img :src="role.headImg || '/icons/logo.png'" alt="" />
        <div>
          <h2>{{ role.name || store.selectedToken?.name || "请选择角色" }}</h2>
          <span role="status">{{ connectionText }}</span>
        </div>
        <router-link to="/tokens">角色管理 ›</router-link>
      </div>
      <button
        v-if="store.selectedToken && !connected"
        class="reconnect"
        type="button"
        :disabled="busy"
        @click="reconnect"
      >
        <RefreshOutline aria-hidden="true" />
        {{ busy ? connectionText : "重新连接" }}
      </button>
      <div class="metrics">
        <div>
          <b>{{ power }}</b
          >战力
        </div>
        <div>
          <b>{{ role.level ?? "—" }}</b
          >角色等级
        </div>
        <div>
          <b>{{ tower }}</b
          >咸将塔
        </div>
      </div>
    </div>
    <h3>常用功能 <button @click="$emit('all')">全部功能 ›</button></h3>
    <FeatureTiles :items="quickLinks" />
    <h3>今日进度</h3>
    <div class="m-list">
      <div v-if="points != null" class="m-points">
        <b>每日任务　{{ points }} / 100</b
        ><n-progress
          type="line"
          :percentage="points"
          :show-indicator="false"
          color="var(--m-accent)"
        />
      </div>
      <router-link v-for="item in daily" :key="item.label" :to="item.to">
        <component :is="item.icon" />{{ item.label }}<span>查看 ›</span>
      </router-link>
    </div>
    <h3>俱乐部与赛事</h3>
    <FeatureTiles :items="categories.赛事" />
  </section>
</template>
<script setup>
import { computed, ref } from "vue";
import { useMessage } from "naive-ui";
import { RefreshOutline } from "@vicons/ionicons5";
import { useTokenStore } from "@/stores/tokenStore";
import { quickLinks, categories } from "./catalog";
import FeatureTiles from "./FeatureTiles.vue";
defineEmits(["all"]);
const store = useTokenStore();
const message = useMessage();
const pending = ref(new Set());
const status = computed(() => {
  const token = store.selectedToken;
  if (!token) return "unselected";
  if (pending.value.has(token.id)) return "connecting";
  return store.getWebSocketStatus(token.id);
});
const connected = computed(() => status.value === "connected");
const busy = computed(() =>
  ["connecting", "disconnecting"].includes(status.value),
);
const connectionText = computed(
  () =>
    ({
      unselected: "未选择角色",
      connected: "已连接",
      connecting: "连接中…",
      disconnecting: "正在断开…",
      error: "连接失败",
    })[status.value] || "未连接",
);

async function reconnect() {
  const token = store.selectedToken;
  if (!token || connected.value || busy.value) return;
  pending.value.add(token.id);
  try {
    const client = await store.createWebSocketConnection(
      token.id,
      token.token,
      token.wsUrl,
    );
    if (!client && store.selectedToken?.id === token.id) {
      message.warning("未能建立连接，请检查其他页面是否已连接后重试");
    }
  } catch {
    if (store.selectedToken?.id === token.id)
      message.error("连接失败，请稍后重试");
  } finally {
    pending.value.delete(token.id);
  }
}
const role = computed(() =>
  connected.value ? store.gameData?.roleInfo?.role || {} : {},
);
const points = computed(() =>
  role.value.dailyTask?.dailyPoint == null
    ? null
    : Math.min(100, Number(role.value.dailyTask.dailyPoint)),
);
const power = computed(() =>
  role.value.power == null
    ? "—"
    : Intl.NumberFormat("zh-CN", {
        notation: "compact",
        maximumFractionDigits: 2,
      }).format(role.value.power),
);
const tower = computed(() => {
  const id = role.value.tower?.id;
  return id == null ? "—" : Math.floor(id / 10) + 1 + "-" + ((id % 10) + 1);
});
const daily = [
  categories.日常[0],
  ...categories.日常.slice(-2),
  categories.活动[0],
];
</script>
<style scoped>
.m-home {
  padding: 14px;
  max-width: 600px;
  margin: auto;
}
.m-hero {
  background:
    radial-gradient(circle at 78% 29%, #e4efff38 8%, transparent 8.4%),
    var(--m-banner);
  border-radius: 18px;
  color: #eaf3ff;
  padding: 17px;
  font-size: 12px;
  position: relative;
  overflow: hidden;
}
.m-hero:before {
  content: "";
  position: absolute;
  inset: 12% 0 0;
  background: #d2e6ff1f;
  clip-path: polygon(
    0 84%,
    18% 50%,
    35% 72%,
    48% 45%,
    53% 55%,
    63% 34%,
    76% 53%,
    89% 19%,
    100% 43%,
    100% 100%,
    0 100%
  );
}
.who,
.metrics,
h3,
.m-list a {
  display: flex;
  align-items: center;
  gap: 10px;
  position: relative;
}
.who img {
  width: 46px;
  height: 46px;
  border-radius: 14px;
  background: white;
}
.who div {
  min-width: 0;
}
.who h2 {
  font-size: 18px;
  color: white;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.who a {
  background: #ffffff20;
  color: white;
  border-radius: 11px;
  margin-left: auto;
  padding: 12px;
  flex: none;
}
.reconnect {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  min-height: 44px;
  margin-top: 14px;
  border-radius: 12px;
  background: #fff;
  color: #194da9;
  font-size: 14px;
  font-weight: 600;
}
.reconnect svg {
  width: 18px;
  height: 18px;
}
.reconnect:disabled {
  opacity: 0.8;
}
.metrics {
  justify-content: space-between;
  margin-top: 18px;
}
.metrics b {
  font-size: 20px;
  display: block;
  color: white;
}
h3 {
  justify-content: space-between;
  font-size: 16px;
  margin: 18px 0 10px;
}
h3 button,
.m-list span {
  color: var(--m-accent);
  background: none;
  font-size: 13px;
}
.m-points {
  padding: 14px 0 6px;
}
.m-list {
  background: var(--bg-primary);
  border-radius: 16px;
  padding: 0 14px;
}
.m-list a {
  min-height: 55px;
  color: var(--text-primary);
}
.m-list a + a {
  border-top: 1px solid var(--border-light);
}
.m-list span {
  margin-left: auto;
}
.m-list svg {
  width: 21px;
  color: var(--m-accent);
}
</style>
