import { test } from "node:test";
import assert from "node:assert/strict";
import { HeroFillInfo } from "../src/utils/HeroList.js";

test("新增鱼灵在各星级显示正确名称", () => {
  const names = {
    1122: "惊雷", 1123: "月华", 1124: "破阵",
    1125: "公乘风", 1126: "母乘风",
    1221: "龙鱼·远见", 1222: "龙鱼·奇袭",
  };
  for (const [id, name] of Object.entries(names)) {
    for (const star of [1, 2, 3, 4, 5]) {
      const artifactId = Number(id) * 10 + star;
      const info = HeroFillInfo({ heroes: [{ artifactId }] });
      assert.equal(info[artifactId].FishInfo.name, name);
    }
  }
});

test("区分未装备和字符串鱼灵编号，并保留鱼珠技能", () => {
  const info = HeroFillInfo({
    heroes: [
      { artifactId: -1 },
      { artifactId: "11255", appendSkill: [{ skillId: 1033007 }] },
    ],
  });
  assert.equal(info[-1]?.FishInfo, undefined);
  assert.equal(info[11255].FishInfo.name, "公乘风");
  assert.equal(info[11255].PearlSkill.name, "碎盾");
});
