<template>
  <div class="club-camp-page">
    <div class="page-header">
      <div>
        <h1>俱乐部自动打营地</h1>
        <p>普通玩家挑战普通和困难目标，跳过困难统帅（3、13、23 号据点）。母猪玩家只打烈狱，无目标时排到队尾。每日赢满 5 次停止挑战，自动执行结束时不足 5 胜会记为异常。</p>
      </div>
      <n-space>
        <input
          ref="masterBinInput"
          type="file"
          accept=".bin,.dmp"
          hidden
          @change="uploadMasterBin"
        />
        <n-button :loading="uploading" @click="masterBinInput?.click?.()"
          >导入主 BIN</n-button
        >
        <n-button :loading="syncing" @click="syncMembers">同步成员</n-button>
        <n-button type="primary" :loading="running" @click="runNow"
          >立即执行</n-button
        >
        <n-button :loading="loading" @click="loadAll">刷新</n-button>
      </n-space>
    </div>

    <n-alert
      v-if="config.masterBinName"
      type="success"
      class="master-bin-alert"
    >
      当前主 BIN：{{ config.masterBinName }}；成员 BIN 自动匹配后端已上传的 BIN。
    </n-alert>
    <n-alert v-else type="warning" class="master-bin-alert">
      尚未导入主 BIN，请先导入后同步成员。
    </n-alert>

    <n-card title="俱乐部基础信息" class="panel-card">
      <div class="club-info-grid">
        <div>
          <span>俱乐部</span
          ><strong>{{ clubInfo.clubName || "未同步" }}</strong>
        </div>
        <div>
          <span>会长</span><strong>{{ clubInfo.leaderName || "-" }}</strong>
        </div>
        <div>
          <span>成员数量</span><strong>{{ members.length }}</strong>
        </div>
        <div>
          <span>已绑定 BIN</span><strong>{{ boundMemberCount }}</strong>
        </div>
        <div>
          <span>主 BIN</span
          ><strong>{{ config.masterBinName || "未导入" }}</strong>
        </div>
        <div>
          <span>自动状态</span
          ><strong>{{ config.enabled ? "已启用" : "已停用" }}</strong>
        </div>
      </div>
    </n-card>

    <n-card title="统一配置" class="panel-card">
      <n-form label-placement="left" label-width="140">
        <n-form-item label="启用自动营地"
          ><n-switch v-model:value="config.enabled"
        /></n-form-item>
        <n-form-item label="执行时间（北京时间）"
          ><n-input
            v-model:value="config.campTime"
            placeholder="10:00～21:59"
            style="width: 140px"
        /></n-form-item>
        <n-alert type="info" style="margin-bottom: 16px">
          营地在北京时间周二至周四每天 10:00 开放，22:00 关闭。自动营地按设定时间执行，普通后端定时任务会避开每次自动营地前后 20 分钟，营地仍在执行时继续等待。
        </n-alert>
        <n-form-item label="每日挑战次数上限"
          ><n-input-number
            v-model:value="config.maxDailyAttacks"
            :min="1"
            :max="10"
        /></n-form-item>
        <n-form-item label="攻击间隔"
          ><n-input-number
            v-model:value="config.attackDelayMs"
            :min="300"
            :max="5000"
            :step="100"
        /></n-form-item>
        <n-form-item label="挑战宠物"
          ><n-switch v-model:value="config.attackPet"
        /></n-form-item>
        <n-form-item label="数据变化重试次数">
          <n-input-number
            v-model:value="config.maxDataRefreshRetries"
            :min="0"
            :max="20"
            :precision="0"
          />
          <span style="margin-left: 12px">0～20 次，0 为不重试；成功挑战后重新计数</span>
        </n-form-item>
        <n-button type="primary" :loading="saving" @click="saveConfig"
          >保存配置</n-button
        >
      </n-form>
    </n-card>

    <n-card :title="`成员（${members.length}）`" class="panel-card">
      <template #header-extra>
        <n-space>
          <n-button
            size="small"
            type="primary"
            :loading="batchEnabling === true"
            :disabled="loading || !members.length || batchEnabling !== null"
            @click="setAllMembersEnabled(true)"
          >一键启用</n-button>
          <n-button
            size="small"
            :loading="batchEnabling === false"
            :disabled="loading || !members.length || batchEnabling !== null"
            @click="setAllMembersEnabled(false)"
          >一键停用</n-button>
        </n-space>
      </template>
      <RowCards v-if="useCards" :columns="memberColumns" :rows="members"/>
        <n-data-table v-else
        :columns="memberColumns"
        :data="members"
        :loading="loading"
        :pagination="false"
      />
    </n-card>

    <n-card title="最近执行日志" class="panel-card">
      <template #header-extra>
        <n-button size="small" :loading="logsLoading" @click="refreshLogs">刷新日志</n-button>
      </template>
      <n-input v-model:value="logSearch" clearable placeholder="搜索玩家、角色 ID、命令、错误码或批次；最近 1000 条，可展开查看详情" style="margin-bottom: 12px" />
      <n-data-table
        :columns="logColumns"
        :data="filteredLogs"
        :row-key="(row) => row.id"
        :loading="loading || logsLoading"
        :pagination="{ pageSize: 20 }"
      />
    </n-card>
  </div>
</template>

<script setup>
import {usePhone} from '@/mobile/catalog'
import RowCards from '@/mobile/RowCards.vue'
import { computed, h, onMounted, reactive, ref } from "vue";
import { NSelect, NSwitch, useMessage } from "naive-ui";
import api from "@/api";
import { LINEUP_RULES } from "@/utils/HeroList.js";

const message = useMessage();
const loading = ref(false);
const saving = ref(false);
const running = ref(false);
const uploading = ref(false);
const syncing = ref(false);
const batchEnabling = ref(null);
const memberSaving = ref(new Set());
const masterBinInput = ref(null);
const members = ref([]);
const logs = ref([]);
const logsLoading = ref(false);
const logSearch = ref("");
const filteredLogs = computed(() => {
  const search = logSearch.value.trim().toLowerCase();
  return search ? logs.value.filter((row) => `${row.id} ${row.message} ${row.status} ${row.runType} ${JSON.stringify(row.detail || {})}`.toLowerCase().includes(search)) : logs.value;
});
const clubInfo = reactive({ clubName: "", leaderName: "" });
const config = reactive({
  enabled: false,
  masterBinName: "",
  campTime: "12:00",
  maxDailyAttacks: 10,
  attackDelayMs: 800,
  maxDataRefreshRetries: 3,
  attackPet: false,
});
const boundMemberCount = computed(
  () => members.value.filter((item) => item.boundBinName).length,
);
const forbiddenLineupOptions = [...LINEUP_RULES.map((rule) => rule.name), "其他"]
  .map((name) => ({ label: name, value: name }));
const formationOptions = Array.from({ length: 6 }, (_, index) => ({
  label: `阵容 ${index + 1}`,
  value: index + 1,
}));
const memberColumns = [
  { title: "成员", key: "name" },
  { title: "角色 ID", key: "roleId" },
  { title: "BIN", key: "boundBinName" },
  {
    title: "启用",
    key: "campEnabled",
    render: (row) =>
      h(NSwitch, {
        value: row.campEnabled,
        disabled: batchEnabling.value !== null || memberSaving.value.has(row.id),
        onUpdateValue: (value) => updateMember(row, { campEnabled: value }),
      }),
  },
  {
    title: "玩家类型",
    key: "campRoleType",
    render: (row) =>
      h(
        "select",
        {
          value: row.campRoleType,
          disabled: memberSaving.value.has(row.id),
          onChange: (event) =>
            updateMember(row, { campRoleType: event.target.value }),
        },
        [
          h("option", { value: "normal" }, "普通玩家（跳过困难统帅）"),
          h("option", { value: "main" }, "母猪玩家（烈狱）"),
        ],
      ),
  },
  {
    title: "出战阵容",
    key: "campFormation",
    render: (row) =>
      h(NSelect, {
        value: row.campFormation,
        options: formationOptions,
        disabled: memberSaving.value.has(row.id),
        style: "min-width: 130px",
        onUpdateValue: (value) => updateMember(row, { campFormation: value }),
      }),
  },
  {
    title: "禁止挑战阵容（多选）",
    key: "campForbiddenLineups",
    render: (row) =>
      h(NSelect, {
        value: row.campForbiddenLineups || [],
        options: forbiddenLineupOptions,
        multiple: true,
        clearable: true,
        filterable: true,
        maxTagCount: 2,
        placeholder: "勾选的阵容不打，不选则不限",
        disabled: memberSaving.value.has(row.id),
        style: "min-width: 230px",
        onUpdateValue: (value) => updateMember(row, { campForbiddenLineups: value }),
      }),
  },
];
const logColumns = [
  {
    type: "expand",
    expandable: (row) => Boolean(row.detail),
    renderExpand: (row) => h("pre", { style: "margin: 0; padding: 12px; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 12px" }, JSON.stringify(row.detail, null, 2)),
  },
  {
    title: "时间",
    key: "createdAt",
    render: (row) => {
      const date = new Date(row.createdAt);
      return Number.isNaN(date.getTime())
        ? row.createdAt
        : date.toLocaleString("zh-CN", {
            timeZone: "Asia/Shanghai",
            hour12: false,
          });
    },
  },
  { title: "类型", key: "runType" },
  { title: "玩家", key: "player", render: (row) => row.detail?.name || "-" },
  { title: "批次", key: "runId", render: (row) => row.detail?.runId || (row.detail?.stage === "run" ? row.id : "-") },
  { title: "状态", key: "status" },
  { title: "消息", key: "message" },
];

async function refreshLogs() {
  logsLoading.value = true;
  try {
    logs.value = await api.clubCamp.listLogs(1000) || [];
  } catch (error) {
    message.error(error.message || "日志加载失败");
  } finally {
    logsLoading.value = false;
  }
}

async function loadAll() {
  loading.value = true;
  try {
    const [campConfig, info, memberList, logList] = await Promise.all([
      api.clubCamp.getConfig(),
      api.clubCamp.getClubInfo(),
      api.clubCamp.listMembers(),
      api.clubCamp.listLogs(1000),
    ]);
    Object.assign(config, campConfig);
    Object.assign(clubInfo, info || {});
    members.value = memberList || [];
    logs.value = logList || [];
  } catch (error) {
    message.error(error?.message || "营地数据加载失败");
  } finally {
    loading.value = false;
  }
}
async function saveConfig() {
  saving.value = true;
  try {
    Object.assign(config, await api.clubCamp.updateConfig({ ...config }));
    message.success("配置已保存");
  } finally {
    saving.value = false;
  }
}
async function updateMember(row, patch) {
  if (memberSaving.value.has(row.id)) return;
  memberSaving.value.add(row.id);
  try {
    Object.assign(row, await api.clubCamp.updateMember(row.id, patch));
  } catch (error) {
    message.error(error.message || "角色配置保存失败");
  } finally {
    memberSaving.value.delete(row.id);
  }
}
async function setAllMembersEnabled(enabled) {
  batchEnabling.value = enabled;
  try {
    members.value = await api.clubCamp.setMembersEnabled(enabled);
    message.success(enabled ? "全部成员已启用" : "全部成员已停用");
  } catch (error) {
    message.error(error.message || "批量设置失败");
  } finally {
    batchEnabling.value = null;
  }
}
async function uploadMasterBin(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;
  uploading.value = true;
  try {
    const form = new FormData();
    form.append("bin", file);
    await api.clubCamp.uploadMasterBin(form);
    await loadAll();
    message.success("主 BIN 导入成功");
  } catch (error) {
    message.error(error.message || "主 BIN 导入失败");
  } finally {
    uploading.value = false;
  }
}
async function syncMembers() {
  syncing.value = true;
  try {
    await api.clubCamp.syncMembers();
    await loadAll();
    message.success("成员同步完成");
  } catch (error) {
    message.error(error.message || "成员同步失败");
  } finally {
    syncing.value = false;
  }
}
async function runNow() {
  running.value = true;
  try {
    const result = await api.clubCamp.run();
    if (result?.skipped) {
      message.info("已有营地任务正在执行");
      return;
    }
    if (result?.failedMembers) {
      message.warning(`执行结束，共攻击 ${result?.attacks || 0} 次，${result.failedMembers} 名玩家执行异常（其中 BIN 登录失败 ${result.skippedMembers || 0} 人），请查看执行日志`);
    } else {
      message.success(`执行完成，共攻击 ${result?.attacks || 0} 次`);
    }
    await loadAll();
  } catch (error) {
    message.error(error.message || "执行营地失败");
  } finally {
    running.value = false;
  }
}
onMounted(loadAll);
const useCards=usePhone()
</script>

<style scoped>
.club-camp-page {
  max-width: 1400px;
  margin: 0 auto;
  padding: 24px;
}
.page-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 20px;
}
.page-header h1 {
  margin: 0 0 8px;
}
.page-header p {
  margin: 0;
  color: #888;
}
.panel-card,
.master-bin-alert {
  margin-bottom: 18px;
}
.club-info-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(180px, 1fr));
  gap: 16px;
}
.club-info-grid > div {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px;
  border-radius: 8px;
  background: rgb(128 128 128 / 8%);
}
.club-info-grid span {
  color: #888;
  font-size: 12px;
}
@media (max-width: 800px) {
  .club-info-grid {
    grid-template-columns: repeat(2, minmax(140px, 1fr));
  }
}
</style>
