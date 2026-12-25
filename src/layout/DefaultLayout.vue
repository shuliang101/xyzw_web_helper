<template>
  <div class="default-layout">
    <nav class="dashboard-nav">
      <div class="nav-container">
        <div class="nav-brand">
          <img src="/icons/logo.png" alt="logo" class="brand-logo">
          <button class="brand-toggle" @click="phone ? showAll() : isMobileMenuOpen = true">
            <n-icon><Menu /></n-icon>
            <span class="brand-text">{{phone ? title : "隐月助手"}}</span>
          </button>
        </div>

        <div class="nav-menu">
          <template v-if="isAdmin">
            <router-link to="/admin/users" class="nav-item" active-class="active">
              <n-icon><People /></n-icon>
              <span>用户管理</span>
            </router-link>
            <router-link to="/club-car/revive-pill-stats" class="nav-item" active-class="active">
              <n-icon><StatsChart /></n-icon>
              <span>复活丹统计</span>
            </router-link>
            <router-link to="/admin/club-camp" class="nav-item" active-class="active">
              <n-icon><Timer /></n-icon>
              <span>自动打营地</span>
            </router-link>
          </template>
          <template v-else>
            <router-link to="/admin/dashboard" class="nav-item" active-class="active">
              <n-icon><Home /></n-icon>
              <span>首页</span>
            </router-link>
            <router-link to="/admin/game-features" class="nav-item" active-class="active">
              <n-icon><Cube /></n-icon>
              <span>游戏功能</span>
            </router-link>
            <router-link to="/tokens" class="nav-item" active-class="active">
              <n-icon><PersonCircle /></n-icon>
              <span>Token 管理</span>
            </router-link>
            <router-link to="/game" class="nav-item" active-class="active">
              <n-icon><GameController /></n-icon>
              <span>打开游戏</span>
            </router-link>
            <router-link to="/admin/server-tasks" class="nav-item" active-class="active">
              <n-icon><Timer /></n-icon>
              <span>定时任务</span>
            </router-link>
            <router-link to="/admin/batch-daily-tasks" class="nav-item" active-class="active">
              <n-icon><Timer /></n-icon>
              <span>批量任务</span>
            </router-link>
            <router-link to="/admin/PushingLevels" class="nav-item" active-class="active">
              <n-icon><ArrowUpCircle /></n-icon>
              <span>主线推关</span>
            </router-link>
          </template>
        </div>

        <div class="nav-user">
          <button v-if="phone && !isAdmin" class="m-role" @click="picking=true">{{ store.selectedToken?.name || '切换角色' }} ▾</button>
          <ThemeToggle />
          <n-dropdown :options="userMenuOptions" @select="handleUserAction">
            <div class="user-info">
              <span class="username">{{ displayName }}</span>
              <n-icon><ChevronDown /></n-icon>
            </div>
          </n-dropdown>
        </div>
      </div>
    </nav>

    <n-drawer v-model:show="isMobileMenuOpen" placement="left" style="width: 260px">
      <div class="drawer-menu">
        <template v-if="isAdmin">
          <router-link to="/admin/users" class="drawer-item" @click="isMobileMenuOpen = false">
            <n-icon><People /></n-icon>
            <span>用户管理</span>
          </router-link>
          <router-link to="/club-car/revive-pill-stats" class="drawer-item" @click="isMobileMenuOpen = false">
            <n-icon><StatsChart /></n-icon>
            <span>复活丹统计</span>
          </router-link>
          <router-link to="/admin/club-camp" class="drawer-item" @click="isMobileMenuOpen = false">
            <n-icon><Timer /></n-icon>
            <span>自动打营地</span>
          </router-link>
        </template>
        <template v-else>
          <router-link to="/admin/dashboard" class="drawer-item" @click="isMobileMenuOpen = false">
            <n-icon><Home /></n-icon>
            <span>首页</span>
          </router-link>
          <router-link to="/admin/game-features" class="drawer-item" @click="isMobileMenuOpen = false">
            <n-icon><Cube /></n-icon>
            <span>游戏功能</span>
          </router-link>
          <router-link to="/tokens" class="drawer-item" @click="isMobileMenuOpen = false">
            <n-icon><PersonCircle /></n-icon>
            <span>Token 管理</span>
          </router-link>
          <router-link to="/game" class="drawer-item" @click="isMobileMenuOpen = false">
            <n-icon><GameController /></n-icon>
            <span>打开游戏</span>
          </router-link>
          <router-link to="/admin/server-tasks" class="drawer-item" @click="isMobileMenuOpen = false">
            <n-icon><Timer /></n-icon>
            <span>定时任务</span>
          </router-link>
          <router-link to="/admin/batch-daily-tasks" class="drawer-item" @click="isMobileMenuOpen = false">
            <n-icon><Timer /></n-icon>
            <span>批量任务</span>
          </router-link>
          <router-link to="/admin/PushingLevels" class="drawer-item" @click="isMobileMenuOpen = false">
            <n-icon><ArrowUpCircle /></n-icon>
            <span>主线推关</span>
          </router-link>
        </template>
      </div>
    </n-drawer>

    <n-drawer v-model:show="picking" placement="bottom" height="65dvh" class="m-drawer">
      <n-drawer-content title="切换角色" closable>
        <n-input v-model:value="filter" placeholder="搜索角色" clearable />
        <button v-for="token in matches" :key="token.id" class="m-choice" @click="pick(token)">
          {{token.name}}<span v-if="token.id===store.selectedToken?.id">当前</span>
        </button>
        <router-link to="/tokens" class="m-choice" @click="picking=false">管理或导入角色 ›</router-link>
      </n-drawer-content>
    </n-drawer>
    <div class="main">
      <router-view />
    </div>
  </div>
</template>

<script setup>
import { usePhone } from '@/mobile/catalog'
import { useTokenStore } from '@/stores/tokenStore'
import { useRoute } from 'vue-router'
import { computed, ref, inject } from 'vue'
import { useRouter } from 'vue-router'
import { useMessage } from 'naive-ui'
import {
  ChatbubbleEllipsesSharp,
  ChevronDown,
  Cube,
  GameController,
  Home,
  Menu,
  People,
  PersonCircle,
  Settings,
  StatsChart,
  Timer,
  ArrowUpCircle,
} from '@vicons/ionicons5'
import { useAuthStore } from '@/stores/auth'
import ThemeToggle from '@/components/Common/ThemeToggle.vue'

const phone=usePhone()
const route=useRoute()
const store=useTokenStore()
const showAll=inject('showMobileDirectory')
const picking=ref(false), filter=ref('')
const matches=computed(()=>store.gameTokens.filter(t=>t.name?.toLowerCase().includes(filter.value.trim().toLowerCase())))
function pick(token){
  if(token.id!==store.selectedToken?.id)store.selectToken(token.id)
  picking.value=false
  filter.value=''
}
const title=computed(()=>({Dashboard:'隐月助手',GameFeatures:'游戏功能',BatchDailyTasks:'批量任务',ServerScheduledTasks:'自动任务',PushingLevels:'战斗推关',Profile:'个人设置',AdminUsers:'用户管理',AdminClubCampSystem:'自动打营地',AdminClubCarSystem:'发车管理'})[route.name] || '隐月助手')
const authStore = useAuthStore()
const router = useRouter()
const message = useMessage()

const isMobileMenuOpen = ref(false)
const isAdmin = computed(() => authStore.user?.role === 'admin')
const displayName = computed(() => authStore.user?.nickname || authStore.user?.username || '未登录')

const userMenuOptions = [
  { label: '退出登录', key: 'logout' },
]

const handleUserAction = (key) => {
  if (key === 'logout') {
    authStore.logout()
    message.success('账号已退出')
    router.push('/login')
  }
}
</script>

<style scoped lang="scss">
.default-layout {
  width: 100%;
  max-width: 100vw;
  min-height: 100vh;
  overflow-x: hidden;
}

.dashboard-nav {
  background: var(--bg-primary);
  border-bottom: 1px solid var(--border-light);
  position: sticky;
  top: 0;
  z-index: var(--z-sticky);
  padding: 0 var(--spacing-lg);
  max-width: 100vw;
}

.nav-container {
  display: flex;
  align-items: center;
  height: 64px;
  max-width: 1400px;
  margin: 0 auto;
  width: 100%;
  padding: 0 var(--spacing-md);
  min-width: 0;
}

.nav-brand {
  display: flex;
  align-items: center;
  margin-right: var(--spacing-xl);
  gap: var(--spacing-sm);
  min-width: 0;
}

.brand-logo {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  object-fit: cover;
}

.brand-toggle {
  border: none;
  background: transparent;
  color: inherit;
  display: none;
  align-items: center;
  gap: var(--spacing-xs);
  cursor: pointer;
  min-width: 0;
}

.brand-text {
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-semibold);
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nav-menu {
  display: flex;
  gap: var(--spacing-md);
  flex: 1;
  overflow-x: auto;
  scrollbar-width: none;
}

.nav-menu::-webkit-scrollbar {
  display: none;
}

.nav-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-xs);
  padding: var(--spacing-sm) var(--spacing-md);
  border-radius: var(--border-radius-medium);
  color: var(--text-secondary);
  text-decoration: none;
  transition: all var(--transition-fast);
}

.nav-item:hover {
  background: var(--bg-tertiary);
  color: var(--text-primary);
}

.nav-item.active {
  background: var(--primary-color-light);
  color: var(--primary-color);
}

.nav-user {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: var(--spacing-md);
  flex-shrink: 0;
}

.main {
  width: 100%;
  max-width: 100vw;
  min-width: 0;
  overflow-x: hidden;
}

.user-info {
  display: flex;
  align-items: center;
  gap: var(--spacing-xs);
  padding: var(--spacing-sm);
  border-radius: var(--border-radius-medium);
  cursor: pointer;
}

.user-info:hover {
  background: var(--bg-tertiary);
}

.username {
  font-weight: var(--font-weight-medium);
  color: var(--text-primary);
}

.drawer-menu {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  padding: var(--spacing-md);
}

.drawer-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-sm) var(--spacing-md);
  border-radius: var(--border-radius-medium);
  color: var(--text-secondary);
  text-decoration: none;
}

.drawer-item.router-link-active {
  background: var(--primary-color-light);
  color: var(--primary-color);
}

@media (max-width: 1024px) {
  .nav-menu {
    display: none;
  }

  .brand-toggle {
    display: inline-flex;
  }
}

@media (max-width: 768px) {
  .dashboard-nav {
    padding: 0 var(--spacing-sm);
  }

  .nav-container {
    height: 58px;
    padding: 0;
    min-width: 0;
  }

  .brand-logo {
    display: none;
  }

  .nav-brand {
    margin-right: var(--spacing-sm);
  }

  .brand-toggle {
    max-width: calc(100vw - 96px);
  }

  .username {
    display: none;
  }
}
</style>
