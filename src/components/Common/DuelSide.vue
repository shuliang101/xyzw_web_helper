<template>
  <section class="team" :class="{ opponent }">
    <button
      class="player"
      :disabled="!role"
      @click="$emit('player')"
      :aria-label="opponent ? '查看对手名片' : '查看我的名片'"
    >
      <img :src="role?.headImg || '/icons/logo.png'" alt="" />
      <span
        ><strong>{{ role?.name || (opponent ? "等待对手" : "我方") }}</strong
        >{{ role?.power || "—"
        }}<small>红淬 {{ role?.red ?? "—" }}</small></span
      >
      <img
        class="pet"
        v-if="role?.pet?.icon"
        :src="role.pet.icon"
        :alt="role.pet.name"
        :title="role.pet.name"
      />
    </button>
    <div class="formation">
      <template v-for="(hero, i) in slots" :key="i">
        <button
          v-if="hero"
          class="unit"
          @click="$emit('hero', hero)"
          :title="hero.heroName"
        >
          <span class="portrait"
            ><img v-if="hero.heroAvate" :src="hero.heroAvate" alt="" /><span
              v-else
              >?</span
            ><em v-if="hero.red != null">{{ hero.red }}</em></span
          >
          <strong>{{ hero.heroName }}</strong>
          <small>Lv.{{ hero.level || "—" }}</small>
          <small class="artifact">{{
            hero.star ? formatStarLevel(hero.star) : "—"
          }}</small>
          <small>{{
            hero.PearlInfo?.FishInfo?.name?.split("·").pop() || "—"
          }}</small>
        </button>
        <span v-else class="unit empty">{{ i + 1 }} 号位</span>
      </template>
    </div>
  </section>
</template>
<script setup>
import { computed } from "vue";
import { formatStarLevel } from "@/utils/HeroList";
import { formation } from "@/utils/duelStats";
const props = defineProps({ role: Object, opponent: Boolean });
defineEmits(["hero", "player"]);
const slots = computed(() => formation(props.role?.heroList));
</script>
<style scoped>
.team {
  min-width: 0;
  --side: var(--m-accent, #2166d5);
}
.opponent {
  --side: #d74b59;
}
button {
  border: 0;
  background: none;
  padding: 0;
  cursor: pointer;
  color: inherit;
  min-width: 0;
}
.player {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 7px 2px 10px;
  text-align: left;
  font-size: 12px;
  font-weight: 600;
}
.player img {
  width: clamp(25px, 8vw, 42px);
  aspect-ratio: 1;
  border-radius: 50%;
  background: var(--bg-secondary);
}
.player img.pet {
  margin-left: auto;
  width: 24px;
}
.player span {
  display: grid;
  min-width: 0;
  gap: 1px;
}
.player strong {
  color: var(--side);
  font-size: 13px;
}
.player small {
  color: #cf5267;
  font-size: 11px;
}
strong,
small {
  display: block;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
.formation {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  row-gap: 10px;
}
.unit {
  grid-column: span 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1px;
  min-width: 0;
  line-height: 1.25;
}
.unit:first-child {
  grid-column: 2 / span 2;
}
.unit strong,
.unit small {
  max-width: 100%;
}
.unit strong {
  font-size: clamp(11px, 3vw, 14px);
}
.unit small {
  font-size: clamp(10px, 2.6vw, 12px);
  color: var(--text-secondary);
}
.unit .artifact {
  color: #b67814;
}
.portrait {
  position: relative;
  display: grid;
  place-items: center;
  width: 88%;
  max-width: 70px;
  aspect-ratio: 1;
  margin-bottom: 3px;
  border-radius: 14px;
  background: linear-gradient(155deg, transparent, #89aff42e);
}
.portrait img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  position: absolute;
}
em {
  position: absolute;
  right: -2px;
  top: -3px;
  border-radius: 5px;
  background: #c63351;
  color: white;
  font: 600 10px/15px sans-serif;
  padding: 0 3px;
}
.empty {
  justify-content: center;
  min-height: 58px;
  color: var(--text-secondary);
  border: 1px dashed var(--border-light);
  border-radius: 10px;
  margin: 2px;
  font-size: 11px;
}
</style>
