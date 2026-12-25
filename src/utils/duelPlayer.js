import {
  HERO_DICT,
  HeroFillInfo,
  formatWeapon,
  legacycolor,
} from "@/utils/HeroList";
import {
  getEquipmentStats,
  isRankHoleCountReliable,
} from "@/utils/equipmentStats";
import { getShowPet } from "@/utils/PetList";
import { activeHeroes } from "./duelStats";

export function power(value) {
  if (value == null) return "—";
  if (value >= 1e8) return (value / 1e8).toFixed(2) + "亿";
  if (value >= 1e4) return (value / 1e4).toFixed(2) + "万";
  return String(value);
}

export function playerCard(role, { own = false, legionInfo, pet } = {}) {
  if (!role) return null;
  const heroes =
    role.heroList ??
    (own || role.battleTeam
      ? activeHeroes(role)
      : Object.values(role.heroes || {}).filter(Boolean));
  const fish = HeroFillInfo({ heroes, pearlMap: role.pearlMap });
  const reliable =
    role.holeCountReliable ?? (own || isRankHoleCountReliable(heroes));
  const heroList = heroes.map((hero) => {
    const data = HERO_DICT[hero.heroId];
    const stats = getEquipmentStats(hero.equipment);
    return {
      ...hero,
      heroName: hero.heroName || data?.name || "未知",
      heroAvate: hero.heroAvate || data?.avatar,
      power: power(hero.power),
      red: hero.red ?? hero.redQuenchCnt ?? stats.redCount,
      hole: hero.hole ?? stats.holeCount,
      holeCountReliable: hero.holeCountReliable ?? reliable,
      HolyBeast: hero.HolyBeast ?? hero.hB?.active,
      HBlevel: hero.HBlevel ?? hero.hB?.order,
      PearlInfo: {
        ...fish[hero.artifactId],
        ...hero.PearlInfo,
        FishInfo: hero.PearlInfo?.FishInfo ?? fish[hero.artifactId]?.FishInfo,
      },
    };
  });
  const stats = legionInfo?.statistics;
  return {
    id: role.roleId ?? role.id,
    name: role.name,
    headImg: role.headImg,
    serverName: role.serverName,
    power: power(role.power),
    heroList,
    red:
      role.totalRedCount ??
      (heroList.length
        ? heroList.reduce((sum, h) => sum + Number(h.red), 0)
        : null),
    hole:
      role.totalHoleCount ??
      heroList.reduce((sum, h) => sum + Number(h.hole), 0),
    reliable,
    weapon: formatWeapon(role.lordWeaponId),
    pet: pet ?? getShowPet({ roleInfo: role }),
    legacy: legacycolor[role.legacy?.color ?? role.legacy]?.name,
    club: role.legionName ?? legionInfo?.name,
    clubPower: power(stats?.["max:power"] ?? role.maxPower),
    clubRed: stats?.["battle:red:quench"] ?? role.legionRedQuench,
  };
}
