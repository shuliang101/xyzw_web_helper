<template>
  <div class="token-import-page">
    <div class="container">
      <!-- 页面头部 -->
      <div class="page-header">
        <div class="header-content">
          <div class="header-top">
            <img src="/icons/logo.png" alt="XYZW" class="brand-logo" />
            <!-- 主题切换按钮 -->
            <ThemeToggle />
          </div>
          <h1>游戏Token管理</h1>
        </div>
      </div>

      <!-- 限流等待提示 -->
      <n-alert
        v-if="rateLimitWaiting"
        type="warning"
        style="margin-bottom: 16px"
      >
        {{ rateLimitMessage }}
      </n-alert>

      <n-modal v-model:show="showMulti" preset="card" title="多账号游戏"
        style="width:min(460px,94vw)" :closable="!openingMulti" :mask-closable="!openingMulti" :close-on-esc="!openingMulti">
        <n-space vertical :size="16">
          <n-select v-model:value="multiIds" multiple filterable clearable placeholder="选择游戏账号"
            :disabled="openingMulti" :options="multiOptions" :max-tag-count="4" />
          <n-text depth="3">每个账号独立运行。多开会增加内存占用，手机建议先开两个窗口。</n-text>
          <n-space justify="space-between">
            <n-button :disabled="openingMulti" @click="multiIds = multiOptions.map(item => item.value)">全选当前列表</n-button>
            <n-button type="primary" :loading="openingMulti" :disabled="!multiIds.length" @click="openMulti">
              打开 {{ multiIds.length }} 个窗口
            </n-button>
          </n-space>
        </n-space>
      </n-modal>

      <!-- Token导入区域 -->
      <a-modal
        class="token-import-modal"
        v-model:visible="showImportForm"
        width="min(40rem, calc(100vw - 32px))"
        :footer="false"
      >
        <template #title>
          <h2>
            <n-icon>
              <Add />
            </n-icon>
            添加游戏Token
          </h2>
        </template>
        <div class="card-header">
          <!-- 导入方式选择 -->
          <n-radio-group
            v-model:value="importMethod"
            class="import-method-tabs"
            size="small"
          >
            <n-radio-button value="wxQrcode"> 微信扫码登录 </n-radio-button>
            <n-radio-button value="singlebin"> BIN单角色获取 </n-radio-button>
          </n-radio-group>
        </div>
        <div class="card-body">
          <manual-token-form
            @cancel="() => (showImportForm = false)"
            @ok="() => (showImportForm = false)"
            v-if="importMethod === 'manual'"
          />
          <url-token-form
            @cancel="() => (showImportForm = false)"
            @ok="() => (showImportForm = false)"
            v-if="importMethod === 'url'"
          />
          <wx-qrcode-form
            @cancel="() => (showImportForm = false)"
            @ok="() => (showImportForm = false)"
            v-if="importMethod === 'wxQrcode'"
          />
          <bin-token-form
            @cancel="() => (showImportForm = false)"
            @ok="() => (showImportForm = false)"
            v-if="importMethod === 'bin'"
          />
          <single-bin-token-form
            @cancel="() => (showImportForm = false)"
            @ok="() => (showImportForm = false)"
            v-if="importMethod === 'singlebin'"
          />
        </div>
      </a-modal>

      <!-- Token列表 -->
      <div v-if="tokenStore.hasTokens" class="tokens-section">
        <div class="section-header">
          <n-space align="center" class="section-filters">
            <h2>我的Token列表 ({{ tokenStore.gameTokens.length }}个)</h2>
            <n-input
              v-model:value="tokenSearch"
              clearable
              size="small"
              placeholder="搜索账号、服务器或备注"
              class="token-search"
            />
            <n-button
              size="small"
              :type="pinnedOnly ? 'warning' : 'default'"
              :aria-pressed="pinnedOnly"
              @click="pinnedOnly = !pinnedOnly"
            >
              <template #icon><n-icon><Pin /></n-icon></template>
              仅置顶
            </n-button>
            <n-radio-group v-model:value="viewMode" size="small">
              <n-radio-button value="list">列表</n-radio-button>
              <n-radio-button value="card">卡片</n-radio-button>
            </n-radio-group>
            <n-divider vertical style="height: 24px"></n-divider>
            <n-button-group size="small" class="token-sort">
              <n-button
                @click="toggleSort('name')"
                :type="sortConfig.field === 'name' ? 'primary' : 'default'"
              >
                名称 {{ getSortIcon("name") }}
              </n-button>
              <n-button
                @click="toggleSort('server')"
                :type="sortConfig.field === 'server' ? 'primary' : 'default'"
              >
                服务器 {{ getSortIcon("server") }}
              </n-button>
              <n-button
                @click="toggleSort('createdAt')"
                :type="sortConfig.field === 'createdAt' ? 'primary' : 'default'"
              >
                创建时间 {{ getSortIcon("createdAt") }}
              </n-button>
              <n-button
                @click="toggleSort('lastUsed')"
                :type="sortConfig.field === 'lastUsed' ? 'primary' : 'default'"
              >
                最后使用 {{ getSortIcon("lastUsed") }}
              </n-button>
          </n-button-group>
        </n-space>
        <div class="header-actions">
            <n-button type="primary" @click="showMulti = true">多账号游戏</n-button>
            <n-button
              v-if="!showImportForm"
              type="primary"
              @click="showImportForm = true"
            >
              <template #icon>
                <n-icon>
                  <Add />
                </n-icon>
              </template>
              添加Token
            </n-button>

            <n-button
              type="info"
              :loading="syncingAllInfo"
              :disabled="syncingAllInfo || tokenStore.gameTokens.length === 0"
              @click="updateAllTokenInfo"
            >
              <template #icon>
                <n-icon><Refresh /></n-icon>
              </template>
              同步角色信息
            </n-button>

            <n-dropdown :options="bulkOptions" @select="handleBulkAction">
              <n-button>
                <template #icon>
                  <n-icon>
                    <Menu />
                  </n-icon>
                </template>
                批量操作
              </n-button>
            </n-dropdown>
          </div>
        </div>

        <div class="tokens-grid" v-if="viewMode === 'card'">
          <a-card
            v-for="(token, index) in sortedTokens"
            :key="token.id"
            draggable="true"
            @dragstart="handleDragStart(index, $event)"
            @dragover="handleDragOver($event)"
            @drop="handleDrop(index, $event)"
            :class="{
              'token-card': true,
              active: selectedTokenId === token.id,
            }"
            @click="selectToken(token)"
          >
            <template #title>
              <a-space class="token-name" align="center">
                <n-button
                  text
                  size="small"
                  :type="token.pinned ? 'warning' : 'default'"
                  :title="token.pinned ? '取消置顶' : '置顶'"
                  :aria-label="token.pinned ? '取消置顶' : '置顶'"
                  :aria-pressed="Boolean(token.pinned)"
                  @dragstart.stop.prevent
                  @click.stop="toggleTokenPin(token)"
                >
                  <template #icon>
                    <n-icon><component :is="token.pinned ? Pin : PinOutline" /></n-icon>
                  </template>
                </n-button>
                <n-avatar
                  v-if="token.avatar"
                  :src="token.avatar"
                  round
                  size="small"
                  fallback-src="/icons/logo.png"
                />
                {{ token.name }}
                <a-tag
                  :color="getServerTagColor(token.id)"
                  v-if="token.server"
                  >{{ token.server }}</a-tag
                >
                <!-- 连接状态指示器 -->
                <a-badge
                  :status="getTokenStyle(token.id)"
                  :text="getConnectionStatusText(token.id)"
                />
                <!-- 连接状态文字 -->
                <!-- <a-tag color="green">
                  {{ getConnectionStatusText(token.id) }}
                </a-tag> -->
              </a-space>
            </template>
            <template #extra>
              <n-dropdown
                :options="getTokenActions(token)"
                @select="(key) => handleTokenAction(key, token)"
              >
                <n-button text>
                  <template #icon>
                    <n-icon>
                      <EllipsisHorizontal />
                    </n-icon>
                  </template>
                </n-button>
              </n-dropdown>
            </template>

            <template #default>
              <div class="token-display">
                <span class="token-label">Token:</span>
                <code class="token-value">{{ maskToken(token.token) }}</code>
              </div>

              <!-- 备注信息 -->
              <div
                v-if="editingRemark === token.id"
                class="token-remark token-remark-edit"
                @click.stop
              >
                <span class="remark-label">备注：</span>
                <n-input
                  v-model:value="tempRemarks[token.id]"
                  type="textarea"
                  :rows="2"
                  placeholder="添加备注信息..."
                  @blur="saveRemark(token)"
                  @keyup.enter="saveRemark(token)"
                  @keyup.esc="cancelEditRemark()"
                  autofocus
                />
              </div>
              <div
                v-else
                class="token-remark"
                @click.stop="startEditRemark(token)"
              >
                <span class="remark-label">备注：</span>
                <span class="remark-value">{{
                  token.remark || "点击添加备注"
                }}</span>
                <n-icon style="margin-left: 4px; color: var(--text-tertiary)">
                  <Create />
                </n-icon>
              </div>

              <a-button
                :loading="refreshingTokens.has(token.id)"
                @click.stop="refreshToken(token)"
              >
                <template #icon>
                  <n-icon>
                    <Refresh />
                  </n-icon>
                </template>
                {{ token.sourceUrl ? "刷新" : "重新获取" }}
              </a-button>

              <div class="token-timestamps">
                <div class="timestamp-item">
                  <span class="timestamp-label">创建：</span>
                  <span class="timestamp-value">{{
                    formatTime(token.createdAt)
                  }}</span>
                </div>
                <div class="timestamp-item">
                  <span class="timestamp-label">使用：</span>
                  <span class="timestamp-value">{{
                    formatTime(token.lastUsed)
                  }}</span>
                </div>
              </div>

              <!-- 存储类型信息 -->
              <div class="storage-info">
                <div class="storage-item">
                  <span class="storage-label">存储类型：</span>
                  <n-tag
                    size="small"
                    :type="
                      token.importMethod === 'url' ||
                      token.importMethod === 'bin' ||
                      token.importMethod === 'wxQrcode' ||
                      token.upgradedToPermanent
                        ? 'success'
                        : 'warning'
                    "
                  >
                    {{
                      token.importMethod === "url" ||
                      token.importMethod === "bin" ||
                      token.importMethod === "wxQrcode" ||
                      token.upgradedToPermanent
                        ? "长期有效"
                        : "临时存储"
                    }}
                  </n-tag>
                </div>

                <!-- 升级选项（仅对临时存储的token显示） -->
                <div
                  v-if="
                    !(
                      token.importMethod === 'url' ||
                      token.importMethod === 'bin' ||
                      token.importMethod === 'wxQrcode' ||
                      token.upgradedToPermanent
                    )
                  "
                  class="storage-upgrade"
                >
                  <n-button
                    size="tiny"
                    type="success"
                    ghost
                    @click.stop="upgradeTokenToPermanent(token)"
                  >
                    <template #icon>
                      <n-icon>
                        <Star />
                      </n-icon>
                    </template>
                    升级为长期有效
                  </n-button>
                </div>
              </div>
            </template>
            <template #actions>
              <n-button
                type="primary"
                size="large"
                block
                :loading="connectingTokens.has(token.id)"
                @click="startTaskManagement(token)"
              >
                <template #icon>
                  <n-icon>
                    <Home />
                  </n-icon>
                </template>
                进入控制台
              </n-button>
            </template>
          </a-card>
        </div>

        <!-- List View -->
        <div class="tokens-list" v-else>
          <n-card
            v-for="(token, index) in sortedTokens"
            :key="token.id"
            draggable="true"
            @dragstart="handleDragStart(index, $event)"
            @dragover="handleDragOver($event)"
            @drop="handleDrop(index, $event)"
            size="small"
            class="token-list-item"
            hoverable
            @click="selectToken(token)"
            :class="{ active: selectedTokenId === token.id }"
          >
            <div class="token-list-row">
              <!-- Info -->
              <n-space align="center" :size="6" class="token-list-info">
                <n-button
                  size="small"
                  quaternary
                  :type="token.pinned ? 'warning' : 'default'"
                  :title="token.pinned ? '取消置顶' : '置顶'"
                  :aria-label="token.pinned ? '取消置顶' : '置顶'"
                  :aria-pressed="Boolean(token.pinned)"
                  @dragstart.stop.prevent
                  @click.stop="toggleTokenPin(token)"
                >
                  <template #icon>
                    <n-icon><component :is="token.pinned ? Pin : PinOutline" /></n-icon>
                  </template>
                </n-button>
                <!-- 连接状态 - 移动到最前端显示 -->
                <div style="min-width: 65px">
                  <a-badge
                    :status="getTokenStyle(token.id)"
                    :text="getConnectionStatusText(token.id)"
                  />
                </div>
                <!-- Avatar -->
                <n-avatar
                  v-if="token.avatar"
                  :src="token.avatar"
                  round
                  size="small"
                  fallback-src="/icons/logo.png"
                />

                <!-- Token基本信息 -->
                <div style="min-width: 100px">
                  <div
                    style="
                      display: flex;
                      align-items: center;
                      flex-wrap: wrap;
                      gap: 2px;
                    "
                  >
                    <span style="font-weight: bold; font-size: 0.95em">{{
                      token.name
                    }}</span>
                    <n-tag
                      size="small"
                      :type="getServerTagType(token.id)"
                      v-if="token.server"
                      >{{ token.server }}</n-tag
                    >
                    <!-- 备注信息 - 显示在服务器信息后面 -->
                    <div
                      v-if="editingRemark === token.id"
                      style="
                        font-size: 0.75em;
                        display: flex;
                        align-items: center;
                        gap: 4px;
                      "
                      @click.stop
                    >
                      <i
                        class="i-mdi:note-outline"
                        style="margin-right: 1px"
                      ></i>
                      <n-input
                        v-model:value="tempRemarks[token.id]"
                        size="small"
                        placeholder="添加备注..."
                        @blur="saveRemark(token)"
                        @keyup.enter="saveRemark(token)"
                        @keyup.esc="cancelEditRemark()"
                        autofocus
                        style="width: 150px"
                      />
                    </div>
                    <div
                      v-else
                      style="
                        font-size: 0.75em;
                        color: var(--text-secondary);
                        white-space: nowrap;
                        overflow: hidden;
                        text-overflow: ellipsis;
                        cursor: pointer;
                        display: flex;
                        align-items: center;
                        gap: 4px;
                      "
                      @click.stop="startEditRemark(token)"
                    >
                      <i
                        class="i-mdi:note-outline"
                        style="margin-right: 1px"
                      ></i>
                      {{ token.remark || "点击添加备注" }}
                      <n-icon
                        style="font-size: 0.8em; color: var(--text-tertiary)"
                      >
                        <Create />
                      </n-icon>
                    </div>
                  </div>
                </div>
              </n-space>

              <!-- Actions -->
              <n-space class="token-list-actions">
                <!-- 存储类型 -->
                <n-tag
                  size="small"
                  :type="
                    token.importMethod === 'url' ||
                    token.importMethod === 'bin' ||
                    token.importMethod === 'wxQrcode' ||
                    token.upgradedToPermanent
                      ? 'success'
                      : 'warning'
                  "
                >
                  {{
                    token.importMethod === "url" ||
                    token.importMethod === "bin" ||
                    token.importMethod === "wxQrcode" ||
                    token.upgradedToPermanent
                      ? "长期"
                      : "临时"
                  }}
                </n-tag>

                <!-- 升级选项（仅对临时存储的token显示） -->
                <n-button
                  v-if="
                    !(
                      token.importMethod === 'url' ||
                      token.importMethod === 'bin' ||
                      token.importMethod === 'wxQrcode' ||
                      token.upgradedToPermanent
                    )
                  "
                  size="small"
                  type="success"
                  ghost
                  @click.stop="upgradeTokenToPermanent(token)"
                >
                  <template #icon>
                    <n-icon>
                      <Star />
                    </n-icon>
                  </template>
                  升级
                </n-button>

                <n-button
                  size="small"
                  type="primary"
                  :loading="connectingTokens.has(token.id)"
                  @click.stop="startTaskManagement(token)"
                >
                  <template #icon>
                    <n-icon>
                      <Home />
                    </n-icon>
                  </template>
                  控制台
                </n-button>
                <n-button
                  size="small"
                  @click.stop="refreshToken(token)"
                  :loading="refreshingTokens.has(token.id)"
                >
                  <template #icon>
                    <n-icon>
                      <Refresh />
                    </n-icon>
                  </template>
                  刷新
                </n-button>
                <n-dropdown
                  :options="getTokenActions(token)"
                  @select="(key) => handleTokenAction(key, token)"
                >
                  <n-button size="small" circle @click.stop>
                    <template #icon>
                      <n-icon>
                        <EllipsisHorizontal />
                      </n-icon>
                    </template>
                  </n-button>
                </n-dropdown>
              </n-space>
            </div>
          </n-card>
        </div>
        <n-empty
          v-if="sortedTokens.length === 0"
          :description="pinnedOnly ? '没有符合条件的置顶 Token' : '没有找到匹配的 Token'"
        />
      </div>

      <!-- 空状态 -->
      <a-empty v-if="!tokenStore.hasTokens && !showImportForm">
        <template #image>
          <i class="mdi:bed-empty"></i>
        </template>
        还没有导入任何Token
        <a-button type="link" @click="openshowImportForm">打开Token管理</a-button>
        <a-button type="link" @click="handleLogout">退出账号</a-button>
      </a-empty>
    </div>

    <!-- 编辑Token模态框 -->
    <n-modal
      v-model:show="showEditModal"
      preset="card"
      title="编辑Token"
      style="width: 500px"
    >
      <n-form
        ref="editFormRef"
        :model="editForm"
        :rules="editRules"
        label-placement="left"
        label-width="80px"
      >
        <n-form-item label="名称" path="name">
          <n-input v-model:value="editForm.name" />
        </n-form-item>
        <n-form-item label="Token字符串" path="token">
          <n-input
            v-model:value="editForm.token"
            type="textarea"
            :rows="3"
            placeholder="粘贴Token字符串..."
            clearable
          />
        </n-form-item>
        <n-form-item label="重新上传BIN">
          <input
            type="file"
            accept=".bin,.dmp"
            @change="handleEditBinChange"
          />
          <div v-if="editBinFileName" class="edit-bin-tip">
            已选择: {{ editBinFileName }}
          </div>
        </n-form-item>
        <n-form-item label="服务器">
          <n-input v-model:value="editForm.server" />
        </n-form-item>
        <n-form-item label="WebSocket地址">
          <n-input v-model:value="editForm.wsUrl" />
        </n-form-item>
        <n-form-item label="备注">
          <n-input
            v-model:value="editForm.remark"
            type="textarea"
            :rows="2"
            placeholder="添加备注信息..."
          />
        </n-form-item>
      </n-form>

      <template #footer>
        <div class="modal-actions">
          <n-button @click="closeEditModal"> 取消 </n-button>
          <n-button type="primary" :loading="isSavingEdit" @click="saveEdit"> 保存 </n-button>
        </div>
      </template>
    </n-modal>
  </div>
</template>

<script setup>
import ManualTokenForm from "./manual.vue";
import UrlTokenForm from "./url.vue";
import BinTokenForm from "./bin.vue";
import singleBinTokenForm from "./singlebin.vue";
import WxQrcodeForm from "./wxqrcode.vue";

import { useTokenStore, selectedTokenId } from "@/stores/tokenStore";
import {
  Add,
  Create,
  EllipsisHorizontal,
  Grid,
  Home,
  Key,
  Menu,
  Pin,
  PinOutline,
  Refresh,
  Star,
  TrashBin,
} from "@vicons/ionicons5";
import { NIcon, NAlert, useDialog, useMessage } from "naive-ui";
import { h, onMounted, onUnmounted, reactive, ref, watch } from "vue";
import { useRouter, useRoute } from "vue-router";
import { prepareMultiGameLaunch, clearMultiGameLaunch, convertBinToLx } from "@/utils/gameLauncher";
import { useAuthStore } from "@/stores/auth";
import api from "@/api";
import { transformToken, scheduleAuthUserRequest } from "@/utils/token";
import { $emit } from "@/stores/events/index.ts";
import useIndexedDB from "@/hooks/useIndexedDB";
const { getArrayBuffer, storeArrayBuffer, deleteArrayBuffer, clearAll } =
  useIndexedDB();
// 接收路由参数
const props = defineProps({
  token: String,
  name: String,
  server: String,
  wsUrl: String,
  api: String,
  auto: Boolean,
});

const router = useRouter();
const message = useMessage();
const dialog = useDialog();
const tokenStore = useTokenStore();
const authStore = useAuthStore();
const handleLogout = () => {
  authStore.logout();
  message.success("账号已退出");
  router.push("/login");
};

// 限流等待状态
const rateLimitWaiting = ref(false);
const rateLimitMessage = ref("");

// 响应式数据
const showImportForm = ref(false);
const isImporting = ref(false);
const showEditModal = ref(false);
const importFormRef = ref(null);
const urlFormRef = ref(null);
const editFormRef = ref(null);
const editingToken = ref(null);
const isSavingEdit = ref(false);
const editBinFile = ref(null);
const editBinBuffer = ref(null);
const editBinFileName = ref("");
const importMethod = ref("wxQrcode");
const refreshingTokens = ref(new Set());
const connectingTokens = ref(new Set());
const syncingAllInfo = ref(false);
// 从localStorage读取上次的视图模式，默认为列表视图
const viewMode = ref(localStorage.getItem("tokenViewMode") || "list");
const dragIndex = ref(null);

// 备注编辑状态管理
const editingRemark = ref(null); // 当前正在编辑备注的tokenId
const tempRemarks = ref({}); // 临时保存编辑中的备注内容
const tokenSearch = ref("");
const pinnedOnly = ref(false);

// 监听视图模式变化，保存到localStorage
watch(viewMode, (newViewMode) => {
  localStorage.setItem("tokenViewMode", newViewMode);
});

// 排序状态管理 - 从localStorage读取上次的排序设置
const savedSortConfig = localStorage.getItem("tokenSortConfig");
const sortConfig = ref(
  savedSortConfig
    ? JSON.parse(savedSortConfig)
    : {
        field: "createdAt", // 排序字段：name, server, createdAt, lastUsed
        direction: "asc", // 排序方向：asc, desc
      },
);

// 排序后的游戏角色Token列表
const sortedTokens = computed(() => {
  const keyword = tokenSearch.value.trim().toLowerCase();
  const source = tokenStore.gameTokens.filter((token) => {
    if (pinnedOnly.value && !token.pinned) return false;
    if (!keyword) return true;
    return [token.name, token.server, token.remark]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(keyword));
  });
  if (sortConfig.value.field === "manual") {
    return source
      .map((token, index) => ({ token, index }))
      .sort(
        (a, b) =>
          Number(Boolean(b.token.pinned)) - Number(Boolean(a.token.pinned)) ||
          a.index - b.index,
      )
      .map(({ token }) => token);
  }

  return [...source].sort((tokenA, tokenB) => {
    const pinnedDifference =
      Number(Boolean(tokenB.pinned)) - Number(Boolean(tokenA.pinned));
    if (pinnedDifference !== 0) return pinnedDifference;
    let valueA, valueB;

    // 根据排序字段获取比较值
    switch (sortConfig.value.field) {
      case "name":
        valueA = tokenA.name?.toLowerCase() || "";
        valueB = tokenB.name?.toLowerCase() || "";
        break;
      case "server":
        valueA = tokenA.server?.toLowerCase() || "";
        valueB = tokenB.server?.toLowerCase() || "";
        break;
      case "createdAt":
        valueA = new Date(tokenA.createdAt || 0).getTime();
        valueB = new Date(tokenB.createdAt || 0).getTime();
        break;
      case "lastUsed":
        valueA = new Date(tokenA.lastUsed || 0).getTime();
        valueB = new Date(tokenB.lastUsed || 0).getTime();
        break;
      default:
        valueA = tokenA.name?.toLowerCase() || "";
        valueB = tokenB.name?.toLowerCase() || "";
    }

    // 根据排序方向比较值
    if (valueA < valueB) {
      return sortConfig.value.direction === "asc" ? -1 : 1;
    }
    if (valueA > valueB) {
      return sortConfig.value.direction === "asc" ? 1 : -1;
    }
    return 0;
  });
});

// 切换排序
const toggleSort = (field) => {
  if (sortConfig.value.field === field) {
    // 如果点击的是当前排序字段，则切换排序方向
    sortConfig.value.direction =
      sortConfig.value.direction === "asc" ? "desc" : "asc";
  } else {
    // 如果点击的是新的排序字段，则默认升序
    sortConfig.value.field = field;
    sortConfig.value.direction = "asc";
  }

  // 保存排序设置到localStorage
  localStorage.setItem("tokenSortConfig", JSON.stringify(sortConfig.value));
};

// 获取排序图标
const getSortIcon = (field) => {
  if (sortConfig.value.field !== field) return null;
  return sortConfig.value.direction === "asc" ? "↑" : "↓";
};

const handleDragStart = (index, event) => {
  dragIndex.value = index;
  event.dataTransfer.effectAllowed = "move";
  // 可以在这里设置拖拽时的预览图等
};

const handleDragOver = (event) => {
  event.preventDefault(); // 允许放置
  event.dataTransfer.dropEffect = "move";
};

const handleDrop = (index, event) => {
  event.preventDefault();
  if (dragIndex.value === null || dragIndex.value === index) return;

  // 使用当前显示的列表（sortedTokens）来进行重新排序
  // 这样可以确保用户看到的顺序就是最终保存的顺序
  const currentTokens = [...sortedTokens.value];
  const draggedItem = currentTokens[dragIndex.value];
  const targetItem = currentTokens[index];
  if (!draggedItem || !targetItem) {
    dragIndex.value = null;
    return;
  }
  if (Boolean(draggedItem.pinned) !== Boolean(targetItem.pinned)) {
    dragIndex.value = null;
    message.info("置顶角色固定显示在前面，可在同类角色之间拖动排序");
    return;
  }

  // 移动元素
  currentTokens.splice(dragIndex.value, 1);
  currentTokens.splice(index, 0, draggedItem);

  // 只调整当前可见角色的位置，保留搜索和筛选隐藏的角色。
  const visibleIds = new Set(currentTokens.map((token) => token.id));
  let visibleIndex = 0;
  tokenStore.gameTokens = tokenStore.gameTokens.map((token) =>
    visibleIds.has(token.id) ? currentTokens[visibleIndex++] : token,
  );

  // 切换到手动排序模式，防止自动排序打乱顺序
  sortConfig.value.field = "manual";
  // 保存排序设置
  localStorage.setItem("tokenSortConfig", JSON.stringify(sortConfig.value));

  dragIndex.value = null;
  message.success("Token 顺序已更新");
};

// 编辑表单
const editForm = reactive({
  name: "",
  token: "",
  server: "",
  wsUrl: "",
  remark: "",
});

const editRules = {
  name: [{ required: true, message: "请输入Token名称", trigger: "blur" }],
  token: [{ required: true, message: "请输入Token字符串", trigger: "blur" }],
};

const readFileAsArrayBuffer = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("读取BIN文件失败"));
    reader.readAsArrayBuffer(file);
  });

const closeEditModal = () => {
  showEditModal.value = false;
  editingToken.value = null;
  editBinFile.value = null;
  editBinBuffer.value = null;
  editBinFileName.value = "";
};

const handleEditBinChange = async (event) => {
  const file = event?.target?.files?.[0];
  if (!file || !editingToken.value) {
    editBinFile.value = null;
    editBinBuffer.value = null;
    editBinFileName.value = "";
    return;
  }

  try {
    const buffer = await readFileAsArrayBuffer(file);
    const nextToken = await transformToken(buffer);
    const parsedMeta = parseBinMetaFromName(file.name);

    editBinFile.value = file;
    editBinBuffer.value = buffer;
    editBinFileName.value = file.name;
    editForm.token = nextToken;

    if (parsedMeta?.server) {
      editForm.server = toServerLabel(parsedMeta.server) || editForm.server;
    }

    message.success("新BIN已读取，保存后生效");
  } catch (error) {
    console.error("读取编辑BIN失败:", error);
    message.error(error?.message || "读取BIN失败");
    editBinFile.value = null;
    editBinBuffer.value = null;
    editBinFileName.value = "";
  } finally {
    if (event?.target) {
      event.target.value = "";
    }
  }
};

const bulkOptions = [
  { label: "刷新所有Token", key: "refreshAll" },
  { label: "同步角色信息", key: "updateInfo" },
  { label: "导出所有Token", key: "export" },
  { label: "导入Token文件", key: "import" },
  { label: "清理过期Token", key: "clean" },
  { label: "断开所有连接", key: "disconnect" },
  { label: "清除所有Token", key: "clear" },
];

/**
 * 手动打开Token管理卡片
 */
const openshowImportForm = () => {
  showImportForm.value = true;
};

const normalizeServerValue = (value) => {
  if (value === null || value === undefined) return "";
  return String(value).replace(/服/g, "").trim();
};

const toServerLabel = (value) => {
  const normalized = normalizeServerValue(value);
  return normalized ? `${normalized}服` : "";
};

const parseBinMetaFromName = (fileName = "") => {
  const baseName = String(fileName || "")
    .trim()
    .replace(/^.*[\\/]/, "")
    .replace(/^\d{10,}_/, "");
  const matched = baseName.match(
    /^bin-(.*?)(?:服|\\u670d)-([0-2])-([0-9]{6,12})-(.+)\.(bin|dmp)$/i,
  );
  if (!matched) {
    return { server: "", roleIndex: "", roleId: "", roleName: "" };
  }
  return {
    server: matched[1] || "",
    roleIndex: matched[2] || "",
    roleId: matched[3] || "",
    roleName: matched[4] || "",
  };
};

const pickBestRemoteBin = (bins, token) => {
  if (!Array.isArray(bins) || !bins.length) return null;

  // Token 与远程 BIN 已建立绑定时必须按 ID 命中，避免同服多个角色被错误匹配。
  if (token?.binId !== undefined && token?.binId !== null) {
    const byId = bins.find((bin) => String(bin?.id) === String(token.binId));
    if (byId) return byId;
  }

  const tokenName = String(token?.name || "").trim();
  const tokenBinName = String(token?.binOriginalName || "").trim();
  const tokenServer = normalizeServerValue(token?.server);

  const scored = bins.map((bin) => {
    const nameCandidates = [
      bin?.originalName,
      bin?.filename,
      bin?.storedName,
      bin?.name,
    ]
      .filter((v) => typeof v === "string" && v.trim())
      .map((v) => String(v).trim());

    const joinedName = nameCandidates.join(" | ");
    const meta = parseBinMetaFromName(nameCandidates[0] || "");
    const metaRoleName = String(meta.roleName || "").trim();
    const metaServer = normalizeServerValue(meta.server);
    const binName = String(bin?.name || "").trim();

    let score = 0;
    if (tokenBinName && nameCandidates.includes(tokenBinName)) score += 200;
    if (tokenName) {
      if (metaRoleName && metaRoleName === tokenName) score += 100;
      if (binName && binName === tokenName) score += 60;
      if (joinedName.includes(tokenName)) score += 40;
    }
    if (tokenServer && metaServer && tokenServer === metaServer) score += 30;

    const ts = new Date(bin?.updatedAt || bin?.createdAt || 0).getTime();
    return { bin, score, ts };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.ts - a.ts;
  });
  return scored[0]?.score > 0 ? scored[0].bin : null;
};

const refreshBinTokenFromRemote = async (token) => {
  if (!authStore.isAuthenticated || !authStore.token) {
    return { refreshed: false, reason: "no-auth" };
  }

  const binsResponse = await fetch("/api/bins", {
    headers: {
      Authorization: `Bearer ${authStore.token}`,
    },
  });
  if (!binsResponse.ok) {
    throw new Error(`加载后端bin失败: ${binsResponse.status}`);
  }

  const binsPayload = await binsResponse.json();
  const bins = Array.isArray(binsPayload?.bins)
    ? binsPayload.bins
    : Array.isArray(binsPayload?.data?.bins)
      ? binsPayload.data.bins
      : Array.isArray(binsPayload?.data)
        ? binsPayload.data
        : [];

  const matchedBin = pickBestRemoteBin(bins, token);
  if (!matchedBin?.id) {
    return { refreshed: false, reason: "not-found" };
  }

  const downloadResponse = await fetch(`/api/bins/${matchedBin.id}/download`, {
    headers: {
      Authorization: `Bearer ${authStore.token}`,
    },
  });
  if (!downloadResponse.ok) {
    throw new Error(`下载后端bin失败: ${downloadResponse.status}`);
  }

  const buffer = await downloadResponse.arrayBuffer();
  const newToken = await transformToken(buffer);
  const parsedMeta = parseBinMetaFromName(
    matchedBin.originalName ||
      matchedBin.filename ||
      matchedBin.storedName ||
      "",
  );

  tokenStore.updateToken(token.id, {
    token: newToken,
    server: toServerLabel(parsedMeta.server) || token.server,
    binId: matchedBin.id,
    binOriginalName:
      matchedBin.originalName ||
      matchedBin.filename ||
      matchedBin.storedName ||
      "",
    lastRefreshed: Date.now(),
  });
  await storeArrayBuffer(token.id, buffer);
  await deleteArrayBuffer(token.name).catch(() => {});

  return { refreshed: true };
};
// 刷新Token
const refreshToken = async (token) => {
  refreshingTokens.value.add(token.id);

  try {
    if (token.importMethod === "url") {
      // 有源URL的token - 从URL重新获取（使用限流）
      const data = await scheduleAuthUserRequest(async () => {
        let response;

        const isLocalUrl =
          token.sourceUrl.startsWith(window.location.origin) ||
          token.sourceUrl.startsWith("/") ||
          token.sourceUrl.startsWith("http://localhost") ||
          token.sourceUrl.startsWith("http://127.0.0.1");

        if (isLocalUrl) {
          response = await fetch(token.sourceUrl);
        } else {
          try {
            response = await fetch(token.sourceUrl, {
              method: "GET",
              headers: {
                Accept: "application/json",
              },
              mode: "cors",
            });
          } catch (corsError) {
            throw new Error(
              `跨域请求被阻止。请确保目标服务器支持CORS。错误详情: ${corsError.message}`,
            );
          }
        }

        if (!response.ok) {
          throw new Error(
            `请求失败: ${response.status} ${response.statusText}`,
          );
        }

        const result = await response.json();

        if (!result.token) {
          throw new Error("返回数据中未找到token字段");
        }

        return result;
      });

      // 更新token信息
      tokenStore.updateToken(token.id, {
        token: data.token,
        server: data.server || token.server,
        lastRefreshed: Date.now(),
      });

      message.success("Token刷新成功");
    } else if (
      token.importMethod === "wxQrcode" ||
      token.importMethod === "bin"
    ) {
      let refreshedFromRemote = false;
      let remoteError = null;

      if (token.importMethod === "bin" && authStore.isAuthenticated) {
        try {
          const remoteResult = await refreshBinTokenFromRemote(token);
          refreshedFromRemote = !!remoteResult?.refreshed;
        } catch (error) {
          remoteError = error;
          console.warn("从后端恢复bin失败，将尝试本地bin:", error);
        }
      }

      if (!refreshedFromRemote) {
        let userToken = await getArrayBuffer(token.id);
        let usedOldKey = false;
        if (!userToken) {
          userToken = await getArrayBuffer(token.name);
          usedOldKey = true;
        }
        if (userToken) {
          const newToken = await transformToken(userToken);
          tokenStore.updateToken(token.id, {
            token: newToken,
            lastRefreshed: Date.now(),
          });
          if (usedOldKey) {
            await storeArrayBuffer(token.id, userToken);
            await deleteArrayBuffer(token.name);
            console.log("已迁移IndexedDB数据:", token.name, "->", token.id);
          }
          if (remoteError) {
            message.warning("后端恢复失败，已回退本地bin刷新Token");
          } else {
            message.success("Token刷新成功");
          }
        } else if (remoteError) {
          throw remoteError;
        } else {
          throw new Error("未找到可用bin数据，无法重新获取Token");
        }
      } else {
        message.success("已从后端bin恢复并刷新Token");
      }
    } else {
      dialog.info({
        title: "重新获取Token",
        content: `Token "${token.name}" 是通过微信扫码登录导入的，没有配置自动刷新地址。

请选择以下操作：
1. 重新手动导入新的Token
2. 尝试重新连接现有Token`,
        positiveText: "重新导入",
        negativeText: "重新连接",
        onPositiveClick: () => {
          showImportForm.value = true;
          importMethod.value = "manual";
          importForm.name = token.name;
          importForm.server = token.server;
          importForm.wsUrl = token.wsUrl;
        },
        onNegativeClick: () => {
          // 断开现有连接
          if (tokenStore.getWebSocketStatus(token.id) === "connected") {
            tokenStore.closeWebSocketConnection(token.id);
          }

          // 尝试重新连接
          setTimeout(() => {
            tokenStore.createWebSocketConnection(
              token.id,
              token.token,
              token.wsUrl,
            );
            message.info("正在尝试重新连接...");
          }, 500);
        },
      });
      return;
    }

    // 如果当前token有连接，需要重新连接
    if (tokenStore.getWebSocketStatus(token.id) === "connected") {
      tokenStore.closeWebSocketConnection(token.id);
      setTimeout(() => {
        tokenStore.createWebSocketConnection(
          token.id,
          token.token,
          token.wsUrl,
        );
      }, 500);
    }
  } catch (error) {
    console.error("刷新Token失败:", error);
    message.error(error.message || "Token刷新失败");
  } finally {
    refreshingTokens.value.delete(token.id);
    // 关闭限流等待提示
    rateLimitWaiting.value = false;
  }
};

// 升级Token为长期有效
const upgradeTokenToPermanent = (token) => {
  dialog.warning({
    title: "升级为长期有效",
    content: `确认要将Token "${token.name}" 升级为长期有效吗？升级后该Token将不会因24小时未使用而被自动清理。`,
    positiveText: "确认升级",
    negativeText: "取消",
    onPositiveClick: () => {
      const success = tokenStore.upgradeTokenToPermanent(token.id);
      if (success) {
        message.success(`Token "${token.name}" 已升级为长期有效！`);
      } else {
        message.error("升级失败，该Token可能已经是长期有效状态");
      }
    },
  });
};

const selectToken = (token, forceReconnect = false) => {
  // 如果有备注正在编辑，保存备注并取消编辑
  if (editingRemark.value) {
    saveCurrentRemark();
    return;
  }

  const isAlreadySelected = selectedTokenId.value === token.id;
  const connectionStatus = getConnectionStatus(token.id);

  // 降噪日志已移除

  // 如果已经选中且已连接，断开连接
  if (
    isAlreadySelected &&
    connectionStatus === "connected" &&
    !forceReconnect
  ) {
    // 断开连接
    tokenStore.closeWebSocketConnection(token.id);
    message.success(`已断开 ${token.name} 的连接`);
    return;
  }

  // 如果未选中但已连接，断开连接
  if (
    !isAlreadySelected &&
    connectionStatus === "connected" &&
    !forceReconnect
  ) {
    // 断开连接
    tokenStore.closeWebSocketConnection(token.id);
    message.success(`已断开 ${token.name} 的连接`);
    return;
  }

  // 如果已经选中但正在连接，也不执行操作
  if (
    isAlreadySelected &&
    connectionStatus === "connecting" &&
    !forceReconnect
  ) {
    message.info(`${token.name} 正在连接中...`);
    return;
  }

  // 选择token（带智能连接判断）
  const result = tokenStore.selectToken(token.id, forceReconnect);

  if (result) {
    if (forceReconnect) {
      message.success(`强制重连：${token.name}`);
    } else if (isAlreadySelected) {
      message.success(`重新连接: ${token.name}`);
    } else {
      message.success(`已选择：${token.name}`);
    }
  } else {
    message.error(`选择Token失败：${token.name}`);
  }
};

const getConnectionStatus = (tokenId) => {
  return tokenStore.getWebSocketStatus(tokenId);
};

const getConnectionStatusText = (tokenId) => {
  const status = getConnectionStatus(tokenId);
  const statusMap = {
    connected: "已连接",
    connecting: "连接中...",
    disconnected: "已断开",
    error: "连接错误",
    disconnecting: "断开中...",
  };
  return statusMap[status] || "未连接";
};

const getTokenStyle = (tokenId) => {
  const status = getConnectionStatus(tokenId);
  const statusMap = {
    connected: "success",
    connecting: "warning",
    disconnected: "danger",
    error: "danger",
    disconnecting: "warning",
  };
  return statusMap[status] || "danger";
};

const getServerTagType = (tokenId) => {
  const status = getConnectionStatus(tokenId);
  // 连接成功时服务器标签使用绿色，其他状态保持红色
  return status === "connected" ? "success" : "error";
};

const getServerTagColor = (tokenId) => {
  const status = getConnectionStatus(tokenId);
  // 连接成功时服务器标签使用绿色，其他状态保持红色
  return status === "connected" ? "green" : "red";
};

const getTokenActions = (token) => {
  const actions = [
    {
      label: token.pinned ? "取消置顶" : "置顶",
      key: "toggle-pin",
      icon: () =>
        h(NIcon, null, {
          default: () => h(token.pinned ? Pin : PinOutline),
        }),
    },
    {
      label: "编辑",
      key: "edit",
      icon: () => h(NIcon, null, { default: () => h(Create) }),
    },
    {
      label: "重新上传BIN",
      key: "edit-bin",
      icon: () => h(NIcon, null, { default: () => h(Add) }),
    },
  ];

  actions.push(
    { type: "divider" },
    {
      label: "删除",
      key: "delete",
      icon: () => h(NIcon, null, { default: () => h(TrashBin) }),
      props: { style: { color: "#e74c3c" } },
    },
  );

  return actions;
};

const handleTokenAction = async (key, token) => {
  switch (key) {
    case "toggle-pin":
      await toggleTokenPin(token);
      break;
    case "edit":
      editToken(token);
      break;
    case "edit-bin":
      editToken(token);
      break;
    case "delete":
      deleteToken(token);
      break;
  }
};

const toggleTokenPin = async (token) => {
  const nextPinned = !Boolean(token.pinned);
  try {
    if (localStorage.getItem("token")) {
      await tokenStore.setTokenPinned(token.id, nextPinned);
    } else {
      tokenStore.updateToken(token.id, { pinned: nextPinned });
    }
    message.success(nextPinned ? `已置顶 ${token.name}` : `已取消置顶 ${token.name}`);
  } catch (error) {
    message.error(error?.message || "置顶状态保存失败");
  }
};

const editToken = (token) => {
  editingToken.value = token;
  editBinFile.value = null;
  editBinBuffer.value = null;
  editBinFileName.value = "";
  Object.assign(editForm, {
    name: token.name,
    token: token.token,
    server: token.server || "",
    wsUrl: token.wsUrl || "",
    remark: token.remark || "",
  });
  showEditModal.value = true;
};

const saveEdit = async () => {
  if (!editFormRef.value || !editingToken.value) return;

  try {
    isSavingEdit.value = true;
    await editFormRef.value.validate();

    const updatePayload = {
      name: editForm.name,
      token: editForm.token,
      server: editForm.server,
      wsUrl: editForm.wsUrl,
      remark: editForm.remark,
    };

    if (editBinFile.value && editBinBuffer.value) {
      await storeArrayBuffer(editingToken.value.id, editBinBuffer.value);
      await deleteArrayBuffer(editingToken.value.name).catch(() => {});

      if (authStore.isAuthenticated) {
        if (editingToken.value.binId) {
          try {
            await api.bins.remove(editingToken.value.binId);
          } catch (error) {
            if (error?.status !== 404) {
              throw error;
            }
          }
        }

        const uploadedFile = new File(
          [new Uint8Array(editBinBuffer.value)],
          editBinFile.value.name,
          { type: "application/octet-stream" },
        );
        const form = new FormData();
        form.append("bin", uploadedFile);
        const uploadResult = await api.bins.upload(form);
        const remoteBin = uploadResult?.bin || uploadResult;

        updatePayload.binId = remoteBin?.id;
        updatePayload.binOriginalName =
          remoteBin?.originalName || editBinFile.value.name || "";
      } else {
        updatePayload.binId = undefined;
        updatePayload.binOriginalName = editBinFile.value.name || "";
      }

      updatePayload.lastRefreshed = Date.now();
      updatePayload.importMethod = "bin";
    }

    const targetTokenId = editingToken.value.id;
    const shouldReconnect = tokenStore.getWebSocketStatus(targetTokenId) === "connected";
    tokenStore.updateToken(editingToken.value.id, updatePayload);

    if (shouldReconnect) {
      tokenStore.closeWebSocketConnection(targetTokenId);
      setTimeout(() => {
        tokenStore.createWebSocketConnection(
          targetTokenId,
          updatePayload.token,
          updatePayload.wsUrl,
        );
      }, 500);
    }

    message.success("Token信息已更新");
    closeEditModal();
  } catch (error) {
    if (error?.message) {
      message.error(error.message);
    }
  } finally {
    isSavingEdit.value = false;
  }
};

// 快速编辑备注功能
const startEditRemark = (token) => {
  editingRemark.value = token.id;
  tempRemarks.value[token.id] = token.remark || "";
};

// 保存备注的通用函数
const saveCurrentRemark = () => {
  if (!editingRemark.value) return;

  const editingTokenId = editingRemark.value;
  const remark = tempRemarks.value[editingTokenId] || "";
  tokenStore.updateToken(editingTokenId, {
    remark: remark,
  });
  editingRemark.value = null;
  message.success("备注已保存");
};

const saveRemark = (token) => {
  saveCurrentRemark();
};

const cancelEditRemark = () => {
  editingRemark.value = null;
};

const deleteToken = (token) => {
  dialog.warning({
    title: "删除Token",
    content: `确定要删除Token "${token.name}" 吗？此操作无法恢复。`,
    positiveText: "确定删除",
    negativeText: "取消",
    onPositiveClick: async () => {
      if (authStore.isAuthenticated && token.binId) {
        try {
          await api.bins.remove(token.binId);
        } catch (error) {
          if (error?.status === 404) {
            message.warning("后端BIN记录不存在，仅删除本地Token");
          } else {
            message.error(error.message || "后端BIN删除失败");
            return;
          }
        }
      }
      await tokenStore.removeToken(token.id);
      message.success("Token已删除");
    },
  });
};

// 批量刷新所有URLToken
const refreshAllTokens = async () => {
  if (!tokenStore.gameTokens.length) {
    message.warning("没有可刷新的Token");
    return;
  }

  const tokensToRefresh = tokenStore.gameTokens.filter(
    (token) =>
      token.importMethod === "url" ||
      token.importMethod === "wxQrcode" ||
      token.importMethod === "bin",
  );
  const manualTokens = tokenStore.gameTokens.filter(
    (token) => token.importMethod === "manual",
  );

  if (tokensToRefresh.length === 0) {
    message.warning("没有支持自动刷新的Token");
    return;
  }

  // 显示确认对话框
  dialog.warning({
    title: "批量刷新Token",
    content: "确定要刷新所有支持自动刷新的Token吗?",
    positiveText: "开始刷新",
    negativeText: "取消",
    onPositiveClick: async () => {
      try {
        let successCount = 0;
        let failCount = 0;

        // 显示进度提示
        const loadingMessage = message.loading(
          `正在批量刷新Token (0/${tokensToRefresh.length})`,
          {
            duration: 0,
          },
        );

        for (let i = 0; i < tokensToRefresh.length; i++) {
          const token = tokensToRefresh[i];

          try {
            // 更新进度显示
            loadingMessage.content = `正在刷新Token (${i + 1}/${tokensToRefresh.length}): ${token.name}`;

            // 调用单个刷新函数（限流器会自动处理等待）
            await refreshToken(token);
            successCount++;
          } catch (error) {
            console.error(`刷新Token "${token.name}" 失败:`, error);
            failCount++;
          }
        }

        // 关闭进度提示
        loadingMessage.destroy();

        // 关闭限流等待提示
        rateLimitWaiting.value = false;

        // 显示结果
        if (failCount === 0) {
          message.success(`批量刷新完成！成功刷新 ${successCount} 个Token`);
        } else {
          message.warning(
            `批量刷新完成，成功 ${successCount} 个，失败 ${failCount} 个`,
          );
        }

        // 如果有手动导入的Token，提示用户
        if (manualTokens.length > 0) {
          message.info(`${manualTokens.length} 个手动导入的Token需要手动刷新`);
        }
      } catch (error) {
        message.error("批量刷新过程中发生错误: " + error.message);
      }
    },
  });
};

const handleBulkAction = (key) => {
  switch (key) {
    case "refreshAll":
      refreshAllTokens();
      break;
    case "updateInfo":
      updateAllTokenInfo();
      break;
    case "export":
      exportTokens();
      break;
    case "import":
      importTokenFile();
      break;
    case "clean":
      cleanExpiredTokens();
      break;
    case "disconnect":
      disconnectAll();
      break;
    case "clear":
      clearAllTokens();
      break;
  }
};

const exportTokens = async () => {
  try {
    for (const token of tokenStore.gameTokens) {
      if (token.token || token.binId == null) continue;
      const result = await tokenStore.refreshTokenFromSavedBin(token.id);
      if (!result.success) throw new Error(`${token.name}：${result.reason}`);
    }
    const data = tokenStore.exportTokens();
    const dataStr = JSON.stringify(data, null, 2);
    const dataBlob = new Blob([dataStr], { type: "application/json" });

    const link = document.createElement("a");
    link.href = URL.createObjectURL(dataBlob);
    link.download = `tokens_backup_${new Date().toISOString().split("T")[0]}.json`;
    link.click();

    message.success("Token数据已导出");
  } catch (error) {
    message.error(error.message || "导出失败");
  }
};

const importTokenFile = () => {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".json";
  input.onchange = (e) => {
    const file = e.target.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const data = JSON.parse(e.target.result);
          const result = tokenStore.importTokens(data);
          if (result.success) {
            message.success(result.message);
          } else {
            message.error(result.message);
          }
        } catch (error) {
          message.error("文件格式错误");
        }
      };
      reader.readAsText(file);
    }
  };
  input.click();
};

const cleanExpiredTokens = async () => {
  const count = await tokenStore.cleanExpiredTokens();
  message.success(`已清理 ${count} 个过期Token`);
};

const disconnectAll = () => {
  tokenStore.gameTokens.forEach((token) => {
    tokenStore.closeWebSocketConnection(token.id);
  });
  message.success("所有连接已断开");
};

const clearAllTokens = () => {
  dialog.error({
    title: "清除所有Token",
    content: "确定要清除所有Token吗？此操作无法恢复！",
    positiveText: "确定清除",
    negativeText: "取消",
    onPositiveClick: async () => {
      await tokenStore.clearAllTokens();
      message.success("所有Token已清除");
    },
  });
};

const waitForTokenConnection = async (tokenId, timeout = 15000) => {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeout) {
    const status = tokenStore.getWebSocketStatus(tokenId);
    if (status === "connected") return true;
    if (status === "error") return false;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return tokenStore.getWebSocketStatus(tokenId) === "connected";
};

// 一键串行同步所有 Token 的真实角色名称、头像和服务器信息
const updateAllTokenInfo = async () => {
  if (syncingAllInfo.value || tokenStore.gameTokens.length === 0) {
    message.warning("没有可更新的Token");
    return;
  }

  dialog.warning({
    title: "更新所有Token信息",
    content:
      "此操作将逐个连接所有Token，获取最新的角色名称和服务器信息，完成后自动断开连接。\n\n预计耗时：约3-5秒/个Token",
    positiveText: "开始更新",
    negativeText: "取消",
    onPositiveClick: async () => {
      if (syncingAllInfo.value) return;
      syncingAllInfo.value = true;
      try {
        let successCount = 0;
        let failCount = 0;
        const totalTokens = tokenStore.gameTokens.length;

        // 显示进度提示
        const loadingMessage = message.loading(
          `正在更新Token信息 (0/${totalTokens})`,
          {
            duration: 0,
          },
        );

        // 顺序处理每个token
        for (let i = 0; i < tokenStore.gameTokens.length; i++) {
          const token = tokenStore.gameTokens[i];
          const initialStatus = tokenStore.getWebSocketStatus(token.id);
          const wasConnected = initialStatus === "connected";
          const hadActiveConnection = initialStatus === "connected" || initialStatus === "connecting";
          const nextConnecting = new Set(connectingTokens.value);
          nextConnecting.add(token.id);
          connectingTokens.value = nextConnecting;

          // 更新进度显示
          loadingMessage.content = `正在同步角色信息 (${i + 1}/${totalTokens}): ${token.name}`;

          try {
            if (!hadActiveConnection) {
              await tokenStore.createWebSocketConnection(token.id, token.token, token.wsUrl);
            }
            const connected = await waitForTokenConnection(token.id);
            if (!connected) throw new Error("连接失败或超时");

            const roleInfo = await tokenStore.sendGetRoleInfo(token.id);
            const role = roleInfo?.role || roleInfo?.roleInfo?.role || roleInfo?.roleInfo || roleInfo;
            if (!role || typeof role !== "object") {
              throw new Error("未获取到角色信息");
            }
            const identitySaved = await tokenStore.syncTokenIdentity(token.id, roleInfo);
            if (!identitySaved && localStorage.getItem("token")) {
              throw new Error("角色信息保存到后端失败");
            }

            successCount++;
          } catch (error) {
            console.error(`更新Token "${token.name}" 失败:`, error);
            failCount++;
          } finally {
            if (!wasConnected) tokenStore.closeWebSocketConnection(token.id);
            const next = new Set(connectingTokens.value);
            next.delete(token.id);
            connectingTokens.value = next;
          }

          // 添加短暂延迟，避免服务器压力过大
          if (i < tokenStore.gameTokens.length - 1) {
            await new Promise((resolve) => setTimeout(resolve, 500));
          }
        }

        // 关闭进度提示
        loadingMessage.destroy();

        // 显示结果
        if (failCount === 0) {
          message.success(`角色信息同步完成！成功 ${successCount} 个Token`);
        } else {
          message.warning(`角色信息同步完成，成功 ${successCount} 个，失败 ${failCount} 个`);
        }
      } catch (error) {
        message.error("更新过程中发生错误: " + error.message);
      } finally {
        syncingAllInfo.value = false;
      }
    },
  });
};

const maskToken = (token) => {
  if (!token) return "";
  const len = token.length;
  if (len <= 8) return token;
  return token.substring(0, 4) + "***" + token.substring(len - 4);
};

const formatTime = (timestamp) => {
  return new Date(timestamp).toLocaleString("zh-CN");
};

const route = useRoute();
const showMulti = ref(route.query.multi === '1');
watch(() => route.query.multi, value => { if (value === '1') showMulti.value = true });
watch(showMulti, visible => {
  if (!visible && route.query.multi === '1') router.replace({ query: { ...route.query, multi: undefined } });
});
const openingMulti = ref(false);
const multiIds = ref([]);
const multiOptions = computed(() => sortedTokens.value.map(t => ({
  value: t.id, label: [t.name, t.server, t.remark].filter(Boolean).join(' · '),
})));
async function openMulti() {
  if (openingMulti.value) return;
  const accounts = sortedTokens.value.filter(t => multiIds.value.includes(t.id));
  if (!accounts.length) return message.warning('请选择当前列表中的账号');
  openingMulti.value = true;
  const byId = new Map(accounts.map(account => [account.id, account]));
  try {
    const storage = { localStorage: window.localStorage, sessionStorage: window.sessionStorage };
    const { launch } = await prepareMultiGameLaunch({
      ...storage, tokens: accounts,
      getArrayBuffer: id => tokenStore.getTokenBinBuffer(byId.get(id)),
    });
    if (!launch.sessions.length) {
      clearMultiGameLaunch(storage);
      return message.warning('所选账号均无法读取有效的 BIN，请检查账号数据');
    }
    if (await router.push('/game-multi')) clearMultiGameLaunch(storage);
  } catch (error) {
    message.error('多开失败，请检查账号数据和浏览器存储空间');
  } finally {
    openingMulti.value = false;
  }
}

const openGame = async () => {
  const token = tokenStore.selectedToken;
  if (!token) {
    message.warning("请先选择一个Token");
    return;
  }
  let binData;
  try {
    binData = await tokenStore.getTokenBinBuffer(token);
  } catch (error) {
    message.error(error.message || "读取 BIN 失败");
    return;
  }
  if (!binData) {
    message.error("未找到该Token的BIN数据");
    return;
  }
  // 转换为 lx 格式后存入 localStorage
  const converted = convertBinToLx(binData);
  const hex = Array.from(converted)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  localStorage.setItem("bin_data_" + token.id, hex);
  localStorage.setItem("current_bin_id", token.id);
  let binList = [];
  try {
    binList = JSON.parse(localStorage.getItem("bin_file_list") || "[]");
  } catch (e) {}
  if (!binList.find((i) => i.id === token.id)) {
    binList.push({
      id: token.id,
      name: token.name || "Token",
      byteLength: binData.byteLength,
      size: (binData.byteLength / 1024).toFixed(1) + " KB",
      order: binList.length,
    });
    localStorage.setItem("bin_file_list", JSON.stringify(binList));
  }
  router.push("/game");
};

// 开始任务管理 - 直接跳转到控制台
const startTaskManagement = (token) => {
  // 选择token
  tokenStore.selectToken(token.id);
  // 直接跳转到控制台，不等待连接
  message.success(`正在进入 ${token.name} 的控制台`);
  router.push("/admin/dashboard");
};

// URL参数处理函数
const handleUrlParams = async () => {
  // 检查是否通过URL传递了token参数
  if (props.token || props.api) {
    try {
      isImporting.value = true;
      let tokenResult = null;

      if (props.api) {
        // 通过API获取token
        // 降噪
        message.info("正在从API获取token...");

        const response = await fetch(props.api, {
          method: "GET",
          headers: {
            Accept: "application/json",
          },
          mode: "cors",
        });

        if (!response.ok) {
          throw new Error(
            `API请求失败: ${response.status} ${response.statusText}`,
          );
        }

        const data = await response.json();

        if (!data.token) {
          throw new Error("API返回数据中未找到token字段");
        }

        // 使用API获取的token
        tokenResult = tokenStore.importBase64Token(
          props.name || data.name || "通过API导入的Token",
          data.token,
          {
            server: props.server || data.server,
            wsUrl: props.wsUrl,
            sourceUrl: props.api,
            importMethod: "url",
          },
        );
      } else if (props.token) {
        // 直接使用URL中的token
        // 降噪
        message.info("正在导入token...");

        tokenResult = tokenStore.importBase64Token(
          props.name || "通过URL导入的Token",
          props.token,
          {
            server: props.server,
            wsUrl: props.wsUrl,
            importMethod: "url",
          },
        );
      }

      if (tokenResult && tokenResult.success) {
        message.success(`Token "${tokenResult.tokenName}" 导入成功！`);

        // 如果auto=true，自动选择并跳转到控制台
        if (props.auto && tokenResult.token) {
          tokenStore.selectToken(tokenResult.token.id);
          message.success("正在跳转到控制台...");
          setTimeout(() => {
            router.push("/admin/dashboard");
          }, 1500);
        } else {
          // 清除URL参数，避免重复处理
          router.replace("/tokens");
        }
      } else {
        throw new Error(tokenResult?.message || "Token导入失败");
      }
    } catch (error) {
      console.error("URL参数处理失败:", error);
      message.error(`导入失败: ${error.message}`);
      // 清除URL参数
      router.replace("/tokens");
    } finally {
      isImporting.value = false;
    }
  }
};

// 监听路由参数变化
watch(() => [props.token, props.api], handleUrlParams, { immediate: false });

// 限流等待事件处理
const handleRateLimitWaiting = (data) => {
  rateLimitWaiting.value = true;
  rateLimitMessage.value = `Token刷新限流等待中，预计等待 ${data.waitSeconds} 秒（队列: ${data.queueSize}）`;
};

// 生命周期
onMounted(async () => {
  tokenStore.initTokenStore();

  // 监听限流等待事件
  $emit.on("token:refresh:waiting", handleRateLimitWaiting);

  const restored = await tokenStore.restoreTokensFromRemoteBins();
  if (restored.error) message.error("加载服务器账号失败，请刷新后重试");

  // 处理URL参数
  await handleUrlParams();

  // 如果没有token且没有URL参数，显示导入表单
  if (!tokenStore.hasTokens && !props.token && !props.api) {
    showImportForm.value = true;
  }
});

onUnmounted(() => {
  // 移除限流等待事件监听
  $emit.off("token:refresh:waiting", handleRateLimitWaiting);
});
</script>

<style scoped lang="scss">
.token-import-page {
  min-height: 100vh;
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  padding: var(--spacing-xl) 0;
}

/* 深色主题下的页面背景 */
[data-theme="dark"] .token-import-page {
  background: linear-gradient(135deg, #0f172a 0%, #1f2937 100%);
}

.container {
  max-width: 1200px;
  margin: 0 auto;
  padding: 0 var(--spacing-lg);
}

.page-header {
  text-align: center;
  margin-bottom: var(--spacing-2xl);
}

.header-content {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-md);
  color: white;
  text-shadow: 0 2px 4px rgba(0, 0, 0, 0.3);
}

.header-top {
  display: flex;
  align-items: center;
  gap: var(--spacing-md);
  position: relative;
  width: 100%;
  justify-content: center;
}

.theme-toggle {
  position: absolute;
  right: 0;
  background: rgba(255, 255, 255, 0.2);
  backdrop-filter: blur(10px);
  border: 1px solid rgba(255, 255, 255, 0.3);
}

.brand-logo {
  width: 64px;
  height: 64px;
  border-radius: var(--border-radius-medium);
  filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.2));
}

.header-content h1 {
  font-size: var(--font-size-3xl);
  font-weight: var(--font-weight-bold);
  margin: 0;
  color: #ffffff;
  text-shadow: 0 2px 8px rgba(0, 0, 0, 0.5);
}

.header-content p {
  font-size: var(--font-size-lg);
  margin: 0;
  color: rgba(255, 255, 255, 0.95);
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.4);
}

.import-section {
  margin-bottom: var(--spacing-2xl);
}

.import-card {
  background: var(--bg-primary);
  border-radius: var(--border-radius-xl);
  padding: var(--spacing-2xl);
  box-shadow: var(--shadow-large);
  max-width: 600px;
  margin: 0 auto;
}

.card-header {
  text-align: center;
  margin-bottom: var(--spacing-xl);

  h2 {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--spacing-sm);
    color: var(--text-primary);
    font-size: var(--font-size-xl);
    margin-bottom: var(--spacing-sm);
  }

  p {
    color: var(--text-secondary);
    margin: 0 0 var(--spacing-md) 0;
  }

  .subtitle {
    font-size: var(--font-size-md);
    color: var(--text-tertiary);
    margin: 0;
    font-weight: var(--font-weight-normal);
  }

  .import-method-tabs {
    margin-top: var(--spacing-md);
    display: flex;
    justify-content: center;
  }
}

.form-tips {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
}

.form-tip {
  color: var(--text-tertiary);
  font-size: var(--font-size-sm);
}

.cors-tip {
  color: var(--warning-color);
  font-weight: var(--font-weight-medium);
}

.connection-actions {
  display: flex;
  gap: var(--spacing-xs);
  align-items: center;
}

/* 深色主题强制覆盖（与全局 data-theme 保持一致） */
[data-theme="dark"] .n-form-item-label,
[data-theme="dark"] .n-form-item-label__text {
  color: #ffffff !important;
}

[data-theme="dark"] .n-input__input,
[data-theme="dark"] .n-input__textarea {
  color: #ffffff !important;
  background-color: rgba(255, 255, 255, 0.1) !important;
}

[data-theme="dark"] .n-input__placeholder {
  color: rgba(255, 255, 255, 0.5) !important;
}

[data-theme="dark"] .n-card {
  background-color: rgba(255, 255, 255, 0.1) !important;
  color: #ffffff !important;
}

[data-theme="dark"] .import-card {
  background: rgba(45, 55, 72, 0.9) !important;
  color: #ffffff !important;
}

[data-theme="dark"] .import-card h2 {
  color: #ffffff !important;
}

[data-theme="dark"] .import-card .subtitle {
  color: rgba(255, 255, 255, 0.7) !important;
}

[data-theme="dark"] .n-collapse-item__header {
  color: #ffffff !important;
}

[data-theme="dark"] .n-collapse-item__content-wrapper {
  background-color: transparent !important;
}

[data-theme="dark"] .n-radio-button {
  color: #ffffff !important;
}

[data-theme="dark"] .n-radio-button--checked {
  background-color: rgba(16, 185, 129, 0.8) !important;
  color: #ffffff !important;
}

[data-theme="dark"] .form-tip {
  color: rgba(255, 255, 255, 0.6) !important;
}

.optional-fields {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--spacing-md);
}

.form-actions {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
  margin-top: var(--spacing-xl);
}

.tokens-section {
  background: var(--bg-primary);
  border-radius: var(--border-radius-xl);
  padding: var(--spacing-xl);
  box-shadow: var(--shadow-medium);
  display: flex;
  flex-direction: column;
  max-height: calc(100vh - var(--spacing-2xl) * 4);
}

/* 深色主题下的列表区域背景 */
[data-theme="dark"] .tokens-section {
  background: rgba(45, 55, 72, 0.9);
  color: #ffffff;
}

/* 深色主题下的固定头部 */
[data-theme="dark"] .section-header {
  background: rgba(45, 55, 72, 0.9);
  border-bottom-color: rgba(255, 255, 255, 0.1);
}

.section-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--spacing-md);
  margin-bottom: var(--spacing-xl);
  position: sticky;
  top: 0;
  z-index: 10;
  background: var(--bg-primary);
  padding: var(--spacing-lg) 0;
  margin: -var(--spacing-xl) -var(--spacing-xl) var(--spacing-md);
  padding: var(--spacing-xl);
  border-bottom: 1px solid var(--border-light);

  h2 {
    color: var(--text-primary);
    font-size: var(--font-size-xl);
    margin: 0;
  }

  // 左侧筛选和排序区域可压缩，右侧操作按钮保持完整宽度，空间不足时自动换行。
  .section-filters {
    flex: 1 1 600px;
    min-width: 0;
    flex-wrap: wrap;
  }
}

.header-actions {
  display: flex;
  gap: var(--spacing-md);
  flex: 0 0 auto;
  flex-wrap: nowrap;
  align-items: center;
}

@media (max-width: 1100px) {
  .header-actions {
    flex-basis: 100%;
    justify-content: flex-end;
  }
}

.tokens-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(350px, 1fr));
  gap: var(--spacing-lg);
  overflow-y: auto;
  padding-right: var(--spacing-sm);
  scrollbar-width: thin;
  scrollbar-color: var(--border-medium) var(--bg-tertiary);
  flex: 1;

  &::-webkit-scrollbar {
    width: 6px;
  }

  &::-webkit-scrollbar-track {
    background: var(--bg-tertiary);
    border-radius: 3px;
  }

  &::-webkit-scrollbar-thumb {
    background: var(--border-medium);
    border-radius: 3px;
  }

  &::-webkit-scrollbar-thumb:hover {
    background: var(--border-dark);
  }
}

.token-card {
  border: 2px solid var(--border-light);
  border-radius: var(--border-radius-large);
  padding: var(--spacing-lg);
  cursor: pointer;
  transition: all var(--transition-normal);

  &:hover {
    box-shadow: var(--shadow-medium);
    transform: translateY(-2px);
  }

  &.active {
    border-color: var(--primary-color);
    box-shadow: 0 0 0 4px rgba(102, 126, 234, 0.1);
  }

  &.connected {
    border-left: 4px solid var(--success-color);
  }
}

.tokens-list {
  overflow-y: auto;
  padding-right: var(--spacing-sm);
  scrollbar-width: thin;
  scrollbar-color: var(--border-medium) var(--bg-tertiary);
  flex: 1;

  &::-webkit-scrollbar {
    width: 6px;
  }

  &::-webkit-scrollbar-track {
    background: var(--bg-tertiary);
    border-radius: 3px;
  }

  &::-webkit-scrollbar-thumb {
    background: var(--border-medium);
    border-radius: 3px;
  }

  &::-webkit-scrollbar-thumb:hover {
    background: var(--border-dark);
  }
}

.token-list-item {
  margin-bottom: 8px;
  border: 1px solid var(--border-light);
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}

.token-list-item:hover,
.token-list-item.active {
  border-color: var(--primary-color);
  box-shadow: 0 2px 10px rgba(102, 126, 234, 0.12);
}

.token-list-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.token-list-info {
  min-width: 0;
}

.token-search {
  width: 220px;
  max-width: 100%;
}

.card-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: var(--spacing-md);
}

.token-info {
  flex: 1;
}

.token-name {
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
  color: var(--text-primary);
  margin: 0 0 var(--spacing-xs) 0;
}

.token-meta {
  display: flex;
  gap: var(--spacing-sm);
  flex-wrap: wrap;
}

.meta-item {
  background: var(--bg-tertiary);
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
  padding: var(--spacing-xs) var(--spacing-sm);
  border-radius: var(--border-radius-small);
}

.card-body {
  margin-bottom: var(--spacing-md);
}

.token-display {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  margin-bottom: var(--spacing-md);
  padding: var(--spacing-sm);
  background: var(--bg-tertiary);
  border-radius: var(--border-radius-medium);
}

.token-label {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
}

.token-value {
  font-family: monospace;
  font-size: var(--font-size-sm);
  color: var(--text-primary);
  flex: 1;
}

.connection-status {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: var(--spacing-md);
}

.status-indicator {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--text-tertiary);

  &.connected {
    background: var(--success-color);
  }

  &.connecting {
    background: var(--warning-color);
  }

  &.error {
    background: var(--error-color);
  }
}

.status-text {
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
}

.token-remark {
  margin: var(--spacing-sm) 0;
  padding: var(--spacing-sm);
  background: var(--bg-tertiary);
  border-radius: var(--border-radius-small);
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
  cursor: pointer;
  transition: all var(--transition-fast);
  display: flex;
  align-items: flex-start;
  gap: var(--spacing-xs);

  &:hover {
    background: var(--bg-secondary);
  }
}

.token-remark-edit {
  cursor: default;
  background: var(--bg-primary);
  border: 1px solid var(--border-medium);

  &:hover {
    background: var(--bg-primary);
  }
}

.remark-label {
  font-weight: var(--font-weight-medium);
  margin-right: var(--spacing-xs);
  color: var(--text-primary);
  flex-shrink: 0;
}

.remark-value {
  font-style: italic;
  flex: 1;
}

.token-timestamps {
  display: flex;
  justify-content: space-between;
  gap: var(--spacing-sm);
}

.timestamp-item {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
}

.timestamp-label {
  font-size: var(--font-size-xs);
  color: var(--text-tertiary);
}

.timestamp-value {
  font-size: var(--font-size-xs);
  color: var(--text-secondary);
}

.card-footer {
  border-top: 1px solid var(--border-light);
  padding-top: var(--spacing-md);
}

/* 连接状态指示器样式 */
.connection-indicator {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  margin-left: var(--spacing-xs);
  position: relative;

  &.connected {
    background-color: #10b981;
    /* 绿色 - 已连接 */
    animation: pulse-green 2s infinite;
  }

  &.connecting {
    background-color: #f59e0b;
    /* 黄色 - 连接中 */
    animation: pulse-yellow 1s infinite;
  }

  &.disconnected {
    background-color: #6b7280;
    /* 灰色 - 已断开 */
  }

  &.error {
    background-color: #ef4444;
    /* 红色 - 连接错误 */
    animation: pulse-red 1s infinite;
  }
}

.connection-status {
  font-size: var(--font-size-xs);
  font-weight: 500;
  padding: 2px 6px;
  border-radius: 4px;

  &.connected {
    color: #10b981;
    background-color: rgba(16, 185, 129, 0.1);
  }

  &.connecting {
    color: #f59e0b;
    background-color: rgba(245, 158, 11, 0.1);
  }

  &.disconnected {
    color: #6b7280;
    background-color: rgba(107, 114, 128, 0.1);
  }

  &.error {
    color: #ef4444;
    background-color: rgba(239, 68, 68, 0.1);
  }
}

@keyframes pulse-green {
  0%,
  100% {
    opacity: 1;
  }

  50% {
    opacity: 0.5;
  }
}

@keyframes pulse-yellow {
  0%,
  100% {
    opacity: 1;
  }

  50% {
    opacity: 0.3;
  }
}

@keyframes pulse-red {
  0%,
  100% {
    opacity: 1;
  }

  50% {
    opacity: 0.6;
  }
}

.empty-state {
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: 400px;
  background: var(--bg-primary);
  border-radius: var(--border-radius-xl);
  box-shadow: var(--shadow-medium);
}

.modal-actions {
  display: flex;
  gap: var(--spacing-md);
  justify-content: flex-end;
}

.edit-bin-tip {
  margin-top: 8px;
  font-size: 12px;
  color: var(--text-secondary);
  word-break: break-all;
}

@media (max-width: 768px) {
  .container {
    padding: 0 var(--spacing-md);
  }

  .tokens-section {
    max-height: none;
  }

  .tokens-grid,
  .tokens-list {
    overflow: visible;
    padding-right: 0;
  }

  .tokens-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .optional-fields {
    grid-template-columns: 1fr;
  }

  .section-header {
    flex-direction: column;
    gap: var(--spacing-md);
    align-items: stretch;
  }

  .section-header .section-filters {
    flex-basis: auto;
  }

  .header-actions {
    flex-wrap: wrap;
    justify-content: flex-start;
    gap: var(--spacing-xs);
  }

  .token-sort {
    flex-wrap: wrap;
  }

  .token-list-row {
    align-items: stretch;
    flex-direction: column;
  }

  .token-list-actions {
    margin-top: 4px;
  }

  .token-timestamps {
    flex-direction: column;
  }

  .storage-info {
    flex-direction: column;
    gap: var(--spacing-sm);
  }
}

/* 存储信息样式 */
.storage-info {
  margin-top: var(--spacing-md);
  padding-top: var(--spacing-md);
  border-top: 1px solid var(--border-light);
}

.storage-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  margin-bottom: var(--spacing-sm);
}

.storage-label {
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
  font-weight: var(--font-weight-medium);
  min-width: 70px;
}

.storage-upgrade {
  margin-top: var(--spacing-xs);
}

:global([data-theme="dark"] .token-import-modal .arco-modal) {
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%) !important;
}

[data-theme="dark"] .token-card {
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
}
</style>
