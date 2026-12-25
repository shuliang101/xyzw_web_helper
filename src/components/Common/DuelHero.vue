<template>
  <!-- 武将详情模态框 -->
  <n-modal
    v-model:show="showHeroModal"
    class="hero-detail-modal"
    preset="card"
    title="武将信息"
    size="large"
    :bordered="false"
    :segmented="{ content: 'soft', footer: 'soft' }"
    :style="{ width: '600px' }"
  >
    <template #header-extra>
      <span class="hero-id">武将ID: {{ hero?.heroId }}</span>
    </template>

    <div v-if="hero" class="hero-modal-content">
      <div class="hero-modal-header">
        <div class="hero-modal-avatar">
          <img
            v-if="hero.heroAvate"
            :src="hero.heroAvate"
            :alt="hero.heroName"
          />
        </div>
        <div class="hero-modal-basic">
          <h3 class="hero-modal-name">{{ hero.heroName }}</h3>
          <div class="hero-modal-stats">
            <span class="stat-item">{{ hero.power }}</span>
            <span class="stat-item">等级: {{ hero.level }}</span>
            <span class="stat-item">星级: {{ hero.star }}</span>
            <n-tag :type="hero.HolyBeast ? 'success' : 'warning'">
              {{ hero.HolyBeast ? "已激活" : "未激活" }}
            </n-tag>
          </div>
        </div>
      </div>

      <div class="hero-modal-details">
        <n-descriptions label-placement="left" :column="phone ? 1 : 3" bordered>
          <n-descriptions-item label="战力">
            {{ hero.power }}
          </n-descriptions-item>
          <n-descriptions-item label="等级">
            {{ hero.level }}
          </n-descriptions-item>
          <n-descriptions-item label="星级">
            {{ hero.star }}
          </n-descriptions-item>
          <n-descriptions-item label="开孔数">
            {{ formatHoleCount(hero.hole, hero.holeCountReliable) }}
          </n-descriptions-item>
          <n-descriptions-item label="红孔数">
            {{ hero.red }}
          </n-descriptions-item>
          <n-descriptions-item label="四圣状态">
            {{ hero.HolyBeast ? "已激活" : "未激活" }}
          </n-descriptions-item>
          <n-descriptions-item label="四圣等级" v-if="hero.HolyBeast">
            {{ hero.HBlevel }}
          </n-descriptions-item>
          <n-descriptions-item label="鱼灵">
            {{
              hero?.PearlInfo?.FishInfo?.name != undefined
                ? hero.PearlInfo?.FishInfo?.name
                : "无"
            }}
          </n-descriptions-item>
          <n-descriptions-item label="鱼珠技能">
            {{
              hero?.PearlInfo?.PearlSkill?.name != undefined
                ? hero.PearlInfo?.PearlSkill?.name
                : "无"
            }}
          </n-descriptions-item>
          <n-descriptions-item label="鱼灵洗练">
            <div v-if="hero?.PearlInfo?.slotMap?.length > 0">
              <div
                v-for="item in hero.PearlInfo.slotMap"
                :key="item.id"
                class="ModalEquipment"
                :style="'background-color:' + item.value"
              ></div>
            </div>
            <div v-else>无</div>
          </n-descriptions-item>
        </n-descriptions>
      </div>

      <div class="hero-modal-equipment">
        <h4 class="section-title">装备详情</h4>
        <div class="equipment-grid">
          <div class="equipment-item">
            <span class="equipment-label">武器:</span>
            <div class="equipment-slots">
              <div
                v-for="(item, idx) in Object.values(
                  Object.values(hero.equipment || {})[0]?.quenches || {},
                )"
                :key="idx"
                class="equipment-slot"
                :class="{ 'red-slot': item.colorId === 6 }"
              ></div>
            </div>
          </div>
          <div class="equipment-item">
            <span class="equipment-label">衣服:</span>
            <div class="equipment-slots">
              <div
                v-for="(item, idx) in Object.values(
                  Object.values(hero.equipment || {})[1]?.quenches || {},
                )"
                :key="idx"
                class="equipment-slot"
                :class="{ 'red-slot': item.colorId === 6 }"
              ></div>
            </div>
          </div>
          <div class="equipment-item">
            <span class="equipment-label">头盔:</span>
            <div class="equipment-slots">
              <div
                v-for="(item, idx) in Object.values(
                  Object.values(hero.equipment || {})[2]?.quenches || {},
                )"
                :key="idx"
                class="equipment-slot"
                :class="{ 'red-slot': item.colorId === 6 }"
              ></div>
            </div>
          </div>
          <div class="equipment-item">
            <span class="equipment-label">坐骑:</span>
            <div class="equipment-slots">
              <div
                v-for="(item, idx) in Object.values(
                  Object.values(hero.equipment || {})[3]?.quenches || {},
                )"
                :key="idx"
                class="equipment-slot"
                :class="{ 'red-slot': item.colorId === 6 }"
              ></div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <template #footer>
      <div class="modal-footer">
        <n-button type="default" @click="showHeroModal = false">关闭</n-button>
      </div>
    </template>
  </n-modal>
</template>
<script setup>
import { usePhone } from "@/mobile/catalog";
import { formatHoleCount } from "@/utils/equipmentStats";
const phone = usePhone();
const showHeroModal = defineModel({ type: Boolean });
defineProps({ hero: Object });
</script>
<style scoped lang="scss">
.hero-detail-modal .hero-modal-content {
  padding: 20px 0;
}

.hero-modal-header {
  display: flex;
  gap: 24px;
  align-items: center;
  margin-bottom: 24px;
  padding-bottom: 20px;
  border-bottom: 1px solid var(--border-light);
}

@media (max-width: 768px) {
  .hero-modal-header {
    flex-direction: column;
    text-align: center;
  }
}

.hero-modal-avatar {
  flex-shrink: 0;
}

.hero-modal-avatar img {
  width: 120px;
  height: 120px;
  border-radius: 50%;
  object-fit: cover;
  border: 3px solid var(--primary-color-light);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
}

.hero-modal-basic {
  flex: 1;
}

.hero-modal-name {
  margin: 0 0 12px 0;
  font-size: 24px;
  font-weight: 600;
}

.hero-modal-stats {
  display: flex;
  gap: 16px;
  align-items: center;
  flex-wrap: wrap;
}

.hero-modal-stats .stat-item {
  font-size: 14px;
  color: var(--text-primary);
}

.hero-modal-stats .stat-item:first-child {
  font-size: 18px;
  font-weight: 600;
  color: var(--primary-color);
}

.hero-modal-details {
  margin-bottom: 24px;
}

.hero-modal-equipment .section-title {
  margin: 0 0 16px 0;
  font-size: 16px;
  font-weight: 600;
}

.equipment-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 16px;
}

.equipment-item {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.equipment-label {
  font-size: 14px;
  color: var(--text-secondary);
}

.equipment-slots {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.equipment-slot {
  width: 20px;
  height: 20px;
  border: 1px solid #d1d5db;
  border-radius: 4px;
  transition: all 0.2s ease;
}

.equipment-slot.red-slot {
  background-color: #ef4444;
  border-color: #ef4444;
  box-shadow: 0 0 0 2px rgba(239, 68, 68, 0.2);
}

/* 鱼珠洗练样式 */
.ModalEquipment {
  display: inline-block;
  width: 18px;
  height: 18px;
  margin-right: 5px;
  border-radius: 2px;
  border: 1px solid rgba(0, 0, 0, 0.1);
}

.modal-footer {
  display: flex;
  justify-content: center;
  gap: 12px;
}
</style>
