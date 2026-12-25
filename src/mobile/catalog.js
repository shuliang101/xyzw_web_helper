import { useMediaQuery } from "@vueuse/core";
import { useRoute, useRouter } from "vue-router";
import { watch } from "vue";
import {
  HomeOutline,
  GameControllerOutline,
  FlashOutline,
  ShieldOutline,
  GridOutline,
  CalendarOutline,
  TrophyOutline,
  PeopleOutline,
  SettingsOutline,
  MapOutline,
  FlagOutline,
  LayersOutline,
  StarOutline,
  HammerOutline,
  FishOutline,
  GiftOutline,
  TimeOutline,
  CarOutline,
  StatsChartOutline,
  PersonOutline,
  ArrowUpCircleOutline,
  ClipboardOutline,
} from "@vicons/ionicons5";

export const usePhone = () => useMediaQuery("(max-width: 768px)");
const link = (label, icon, path, query = {}) => ({
  label,
  icon,
  to: { path, query },
});
export const game = (label, icon, section, sub) =>
  link(label, icon, "/admin/game-features", { section, sub });
const batch = (label, category, task) =>
  link(
    label,
    FlashOutline,
    "/admin/batch-daily-tasks",
    category ? { category, task } : {},
  );
export const mainLinks = [
  link("首页", HomeOutline, "/admin/dashboard"),
  game("游戏", GameControllerOutline, "daily"),
  {
    ...link("自动任务", TimeOutline, "/admin/server-tasks"),
    alias: "定时任务",
  },
  game("俱乐部", ShieldOutline, "club"),
];
export const allLink = { label: "全部", icon: GridOutline };
export const adminLinks = [
  link("用户管理", PeopleOutline, "/admin/users"),
  link("发车管理", CarOutline, "/admin/club-car"),
  link("自动打营地", FlagOutline, "/admin/club-camp"),
  link("复活丹统计", StatsChartOutline, "/club-car/revive-pill-stats"),
];
export const carLinks = [
  link("发车监视", CarOutline, "/club-car/monitor"),
  link("成员绑定", PeopleOutline, "/club-car/bind"),
];
const group = (section, rows) =>
  rows.map(([label, sub, icon]) => game(label, icon, section, sub));
export const categories = {
  日常: group("daily", [
    ["每日任务", "dailyTasks", ClipboardOutline],
    ["我的阵容", "team", PeopleOutline],
    ["咸将塔", "tower", LayersOutline],
    ["怪异塔", "weird", FlagOutline],
    ["盐罐机器人", "bottle", TimeOutline],
    ["挂机奖励", "hang", GiftOutline],
  ]),
  活动: group("activity", [
    ["月度任务", "monthly", CalendarOutline],
    ["咸鱼大冲关", "study", StarOutline],
    ["换皮闯关", "skin", FlagOutline],
  ]),
  游戏工具: group("tools", [
    ["宝箱助手", "box", GiftOutline],
    ["钓鱼助手", "fish", FishOutline],
    ["招募助手", "recruit", PeopleOutline],
    ["升星助手", "star", StarOutline],
    ["竞技场助手", "arena", TrophyOutline],
    ["梦境助手", "dream", MapOutline],
    ["武将升级", "upgrade", ArrowUpCircleOutline],
    ["洗练助手", "refine", HammerOutline],
  ]),
  俱乐部: group("club", [
    ["俱乐部概览", "overview", ShieldOutline],
    ["成员管理", "members", PeopleOutline],
    ["历史战绩", "history", StatsChartOutline],
    ["怪异塔信息", "weirdtower", LayersOutline],
  ]),
  赛事: [
    game("蟠桃园", GiftOutline, "peachGroup", "peach"),
    game("蟠桃园战绩", StatsChartOutline, "peachGroup", "peachBattle"),
    game("营地挑战", FlagOutline, "campChallengeGroup", "battleMap"),
    game("逐鹿盐山", TrophyOutline, "apexChallengeGroup", "overview"),
    {
      ...game("切磋", FlashOutline, "fightPvp"),
      alias: "查询角色 角色查询 查询对手",
    },
  ],
  盐场: group("saltFieldGroup", [
    ["盐场", "warrank", ShieldOutline],
    ["周战绩", "weekBattle", CalendarOutline],
    ["月战绩", "monthBattle", StatsChartOutline],
    ["盐场地图", "legionWarMap", MapOutline],
    ["盐场战况", "legionWarStatistics", FlagOutline],
  ]),
  排行榜: group("rankGroup", [
    ["区服榜", "serverrank", StatsChartOutline],
    ["巅峰榜", "toprank", TrophyOutline],
    ["俱乐部榜", "topclubrank", ShieldOutline],
    ["黄金积分榜", "goldclubrank", StarOutline],
    ["伟大航路积分榜", "greatRouteRank", MapOutline],
    ["月赛分组", "monthlyClubGroup", PeopleOutline],
  ]),
  账号与任务: [
    link("角色管理", PersonOutline, "/tokens"),
    link("游戏窗口", GameControllerOutline, "/game"),
    link("多账号游戏", GameControllerOutline, "/tokens", { multi: "1" }),
    link("战斗推关", ArrowUpCircleOutline, "/admin/PushingLevels"),
    batch("批量任务"),
    link("个人设置", SettingsOutline, "/admin/profile"),
    batch("运行日志", "logs"),
  ],
};
export const quickLinks = [
  "每日任务",
  "战斗推关",
  "批量任务",
  "角色管理",
  "蟠桃园",
  "盐场",
  "营地挑战",
  "区服榜",
].map((label) =>
  Object.values(categories)
    .flat()
    .find((item) => item.label === label),
);
export const searchExtras = [
  ...group("campChallengeGroup", [
    ["今日战绩", "todayDetails", CalendarOutline],
    ["本周天梯", "weekRoster", TrophyOutline],
    ["阵容表", "lineupTable", PeopleOutline],
  ]),
  ...group("apexChallengeGroup", [
    ["逐鹿盐山赛程", "schedule", CalendarOutline],
    ["逐鹿盐山竞猜", "bet", StarOutline],
    ["逐鹿盐山助威", "vote", FlagOutline],
  ]),
];
export const batchLabels = {
  daily:
    "预约当前赛事 领取挂机 一键加钟 重置罐子 一键领取罐子 一键俱乐部签到 批量申请俱乐部 一键答题 一键竞技场战斗3次 一键配置黑市清单 一键黑市采购 一键领取珍宝阁 一键灯神扫荡 营地挑战 一键玄武赐福",
  dungeon:
    "一键爬塔 一键梦境 一键换皮闯关 一键领取蟠桃园任务 一键购买梦境商品 一键竞猜 逐鹿盐山竞猜",
  weirdTower:
    "怪异塔一键完成 一键爬怪异塔 一键使用怪异塔道具 一键怪异塔合成 一键领取怪异塔免费道具",
  resource:
    "批量开箱 按积分开箱 领取宝箱积分 批量钓鱼 批量招募 一键使用兑换码 一键英雄升星 一键图鉴升星 一键领取图鉴奖励 一键购买四圣碎片 一键购买俱乐部5皮肤币",
  legacy: "批量功法残卷领取 批量功法残卷赠送",
  monthly: "一键钓鱼补齐 一键竞技场补齐 月赛助威",
};
export const batchEntries = Object.entries(batchLabels).flatMap(([key, s]) =>
  s.split(" ").map((t) => batch(t, key, t)),
);
// Direct links only select a view, never start an action.
export function useSectionTab(section, model, allowed) {
  const route = useRoute();
  const router = useRouter();
  const phone = usePhone();
  watch(model, (sub) => {
    const { query } = route;
    if (
      phone.value &&
      query.section === section &&
      allowed.includes(sub) &&
      sub !== (query.sub || allowed[0])
    ) {
      router.replace({ query: { ...query, sub } });
    }
  });
  watch(
    () => [route.query.section, route.query.sub],
    ([key, sub]) => {
      if (key === section)
        model.value = allowed.includes(sub) ? sub : allowed[0];
    },
    { immediate: true },
  );
}
