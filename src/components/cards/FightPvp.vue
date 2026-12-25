<template>
  <div class="fight-pvp-container" :class="{ embedded: opponent }">
    <div v-if="!opponent" class="modes">
      <button
        v-for="(name, i) in ['单人切磋', '俱乐部切磋']"
        :key="name"
        :class="{ selected: mode === i }"
        :disabled="busy"
        @click="changeMode(i)"
      >
        {{ name }}
      </button>
    </div>
    <div class="controls">
      <div v-if="!opponent" class="lookup">
        <input
          v-if="!mode"
          v-model.trim="target"
          aria-label="对手角色 ID"
          placeholder="对手 ID"
          inputmode="numeric"
          enterkeyhint="search"
          :disabled="busy"
          @keydown.enter.prevent="lookup"
        />
        <select
          v-else
          v-model="target"
          aria-label="俱乐部成员"
          :disabled="busy"
          @change="lookup"
        >
          <option value="" disabled>
            {{ members.length ? "选择成员" : "暂无成员" }}
          </option>
          <option
            v-for="m in members"
            :key="m.roleId"
            :value="String(m.roleId)"
          >
            {{ m.name }} · {{ m.roleId }}
          </option>
        </select>
        <button
          :disabled="busy || !validId"
          @click="lookup"
          aria-label="查询角色"
          title="查询角色"
        >
          查询
        </button>
      </div>
      <label
        ><input
          v-model.number="count"
          type="number"
          aria-label="切磋次数"
          inputmode="numeric"
          min="1"
          :max="limit"
          :disabled="busy"
        />次</label
      >
      <label
        ><input
          v-model.number="delay"
          type="number"
          aria-label="间隔毫秒"
          inputmode="numeric"
          min="100"
          max="10000"
          :disabled="busy"
        />ms</label
      >
      <button v-if="running" class="stop" @click="stop" :disabled="stopping">
        {{ stopping ? "停止中" : "停止" }}
      </button>
      <button
        v-else
        class="start"
        :disabled="busy || disabled || !validId || !validOptions"
        @click="start"
      >
        {{ querying ? "查询中" : "开始切磋" }}
      </button>
    </div>
    <small v-if="!validOptions" class="note"
      >请输入 1–{{ limit }} 次，间隔 100–10000 毫秒，均为整数</small
    >
    <small v-else-if="!opponent && !validId" class="note">{{
      mode
        ? "选择本俱乐部成员后可查看阵容"
        : "输入角色 ID 可先查询，或直接开始切磋"
    }}</small>
    <MobileDuel
      :mine="mine"
      :rival="rival"
      :rows="rows"
      :planned="planned"
      :state="state"
      :busy="busy"
    />
  </div>
</template>
<script setup>
import { computed, ref, watch, onBeforeUnmount } from "vue";
import { useMessage } from "naive-ui";
import { useTokenStore } from "@/stores/tokenStore";
import { getShowPet } from "@/utils/PetList";
import { playerCard } from "@/utils/duelPlayer";
import { readBattle } from "@/utils/duelStats";
import MobileDuel from "@/mobile/MobileDuel.vue";
const props = defineProps({ opponent: Object, disabled: Boolean });
const store = useTokenStore(),
  message = useMessage();
const mode = ref(0),
  target = ref(""),
  count = ref(1),
  delay = ref(500);
const querying = ref(false),
  running = ref(false),
  stopping = ref(false);
const rows = ref([]),
  planned = ref(0),
  state = ref(""),
  loaded = ref(null);
const busy = computed(() => running.value || querying.value);
const limit = computed(() => (props.opponent ? 100 : 50));
const validOptions = computed(
  () =>
    Number.isInteger(count.value) &&
    count.value >= 1 &&
    count.value <= limit.value &&
    Number.isInteger(delay.value) &&
    delay.value >= 100 &&
    delay.value <= 10000,
);
const role = computed(() => store.gameData?.roleInfo?.role);
const club = computed(() => store.gameData?.legionInfo?.info);
const members = computed(() =>
  Object.values(club.value?.members ?? {}).filter(
    (m) => m?.roleId && String(m.roleId) !== String(role.value?.roleId),
  ),
);
const mine = computed(() =>
  playerCard(role.value, { own: true, legionInfo: club.value }),
);
const rival = computed(() =>
  props.opponent ? playerCard(props.opponent) : loaded.value,
);
const tokenId = computed(() => store.selectedToken?.id);
watch(tokenId, () => {
  if (mode.value) target.value = "";
});
const id = computed(() => String(props.opponent?.id ?? target.value));
const validId = computed(
  () =>
    /^\d+$/.test(id.value) &&
    Number.isSafeInteger(Number(id.value)) &&
    Number(id.value) > 0,
);
let version = 0,
  wake;
function stop() {
  stopping.value = true;
  wake?.();
}
function reset() {
  version++;
  stop();
  loaded.value = null;
  rows.value = [];
  planned.value = 0;
  state.value = "";
  querying.value = false;
  running.value = false;
  stopping.value = false;
}
watch([id, tokenId], reset, { flush: "sync" });
onBeforeUnmount(reset);
function changeMode(next) {
  if (busy.value || next === mode.value) return;
  mode.value = next;
  target.value = "";
  if (
    next &&
    tokenId.value &&
    store.getWebSocketStatus(tokenId.value) === "connected"
  )
    store.sendMessage(tokenId.value, "legion_getinfo");
}
function connected() {
  if (!tokenId.value) message.warning("请先选择角色");
  else if (store.getWebSocketStatus(tokenId.value) !== "connected")
    message.warning("请先在首页重新连接");
  else return true;
  return false;
}
async function lookup() {
  if (!validId.value || busy.value || !connected()) return false;
  const request = version;
  querying.value = true;
  loaded.value = null;
  rows.value = [];
  planned.value = 0;
  state.value = "";
  try {
    const response = await store.sendMessageWithPromise(
      tokenId.value,
      "rank_getroleinfo",
      {
        bottleType: 0,
        includeBottleTeam: false,
        isSearch: false,
        roleId: Number(id.value),
        includePet: true,
        includePetDetail: true,
      },
      8000,
    );
    if (request !== version) return false;
    const data = response?.body?.roleInfo ? response.body : response;
    if (
      !data?.roleInfo ||
      (data.roleInfo.roleId &&
        Number(data.roleInfo.roleId) !== Number(id.value))
    )
      throw new Error("未查询到对应角色");
    loaded.value = playerCard(
      { ...data.roleInfo, roleId: id.value },
      { legionInfo: data.legionInfo, pet: getShowPet(data) },
    );
    return true;
  } catch (error) {
    if (request === version) message.error(error.message || "查询失败");
    return false;
  } finally {
    if (request === version) querying.value = false;
  }
}
function pause(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(finish, ms);
    function finish() {
      clearTimeout(timer);
      wake = undefined;
      resolve();
    }
    wake = finish;
  });
}
async function start() {
  if (
    busy.value ||
    props.disabled ||
    !validId.value ||
    !validOptions.value ||
    !connected()
  )
    return;
  const request = version,
    token = tokenId.value,
    targetId = Number(id.value);
  if (!rival.value && !(await lookup())) return;
  if (request !== version || props.disabled) return;
  planned.value = count.value;
  rows.value = [];
  running.value = true;
  stopping.value = false;
  state.value = "切磋中";
  try {
    for (let i = 0; i < planned.value; i++) {
      if (request !== version || stopping.value) break;
      if (store.getWebSocketStatus(token) !== "connected") {
        state.value = "连接中断";
        break;
      }
      let response;
      try {
        response = await store.sendMessageWithPromise(
          token,
          "fight_startpvp",
          { targetId },
          10000,
        );
      } catch (error) {
        response = {
          code: String(error?.message ?? error).includes("400340")
            ? 400340
            : null,
        };
      }
      if (request !== version) return;
      rows.value.push(readBattle(response));
      if (Number(response?.code ?? response?.body?.code) === 400340) {
        state.value = "请求过快，已停止";
        break;
      }
      if (!stopping.value && i + 1 < planned.value) await pause(delay.value);
    }
    if (request === version && state.value === "切磋中")
      state.value = stopping.value ? "已停止" : "切磋完成";
  } finally {
    if (request === version) {
      running.value = false;
      stopping.value = false;
    }
  }
}
defineExpose({ fetchfightPVP: start });
</script>
<style scoped lang="scss">
.fight-pvp-container {
  color: var(--text-primary);
  background: var(--bg-primary);
  padding: 12px;
  border-radius: 16px;
  width: 100%;
  max-width: 860px;
  min-width: 0;
  box-sizing: border-box;
  margin: auto;
  container-type: inline-size;
}
.embedded {
  padding: 0;
}
.modes,
.lookup,
.controls label {
  background: var(--m-canvas, var(--bg-secondary));
  border-radius: 10px;
  display: flex;
  align-items: center;
  min-width: 0;
}
.modes {
  padding: 3px;
  gap: 4px;
  margin-bottom: 10px;
}
button,
input,
select {
  color: inherit;
  border: none;
  background: none;
  font: inherit;
  box-sizing: border-box;
  min-width: 0;
  padding: 0;
  min-height: 40px;
}
button {
  cursor: pointer;
  font-weight: 600;
  border-radius: 9px;
}
button:disabled {
  opacity: 0.6;
  cursor: default;
}
.modes button {
  flex: 1;
  font-size: 14px;
}
.selected {
  color: var(--m-accent, #2464dd);
  background: var(--bg-primary);
  box-shadow: 0 2px 5px #12386812;
}
.controls {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 15% 20% 24%;
  gap: 5px;
  font-size: 13px;
}
.embedded .controls {
  grid-template-columns: 1fr 1fr 1.4fr;
}
.lookup input,
.lookup select {
  width: 100%;
  flex: 1;
  padding-left: 6px;
  font-size: 13px;
}
.lookup option {
  background: var(--bg-primary);
}
.lookup button {
  font-size: 12px;
  color: var(--m-accent, #2166d5);
  padding: 0 6px;
}
.controls label {
  font-size: 11px;
  color: var(--text-secondary);
  padding-right: 4px;
  justify-content: center;
  white-space: nowrap;
}
.controls label input {
  width: 100%;
  text-align: center;
  color: var(--text-primary);
  font-size: 13px;
  appearance: textfield;
}
input::-webkit-inner-spin-button {
  appearance: none;
}
.start,
.stop {
  color: white;
  background: #1c62dc;
}
.stop {
  background: #c63b51;
}
.note {
  display: block;
  color: var(--text-secondary);
  margin-top: 8px;
  font-size: 12px;
}
@container (max-width:335px) {
  .controls {
    grid-template-columns: 1fr 1fr 1.3fr;
  }
  .lookup {
    grid-column: 1/-1;
  }
}
</style>
