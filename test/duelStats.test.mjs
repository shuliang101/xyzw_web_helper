import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readBattle,
  summarizeBattles,
  activeHeroes,
  formation,
} from "../src/utils/duelStats.js";

const side = (...hp) => ({
  teamInfo: Object.fromEntries(
    hp.map((value, i) => [i, value == null ? null : { hp: value }]),
  ),
});
const fight = (result) => readBattle({ body: { battleData: { result } } });

test("draws count toward win rate but invalid responses do not", () => {
  const rows = Array.from({ length: 20 }, (_, i) =>
    fight({
      isWin: i < 15,
      isDraw: i === 19,
      roundCount: i < 15 ? 4 : 6,
      sponsor: side(1, null, i === 0 ? 0 : 2),
      accept: side(0, 1),
    }),
  );
  const stats = summarizeBattles([...rows, readBattle(null), fight({})]);
  assert.equal(stats.rate, "75.0");
  assert.equal(stats.valid, 20);
  assert.equal(stats.errors, 2);
  assert.equal(stats.draws, 1);
  assert.equal(stats.left.wins, 15);
  assert.equal(stats.right.wins, 4);
  assert.equal(stats.left.intact, 14);
  assert.equal(stats.right.intact, 0);
  assert.equal(stats.left.average, "4.0");
  assert.equal(stats.right.average, "6.0");
});

test("missing data stays unknown and zero wins are valid", () => {
  const row = readBattle({
    battleData: {
      result: { isWin: false, sponsor: { teamInfo: [{ hp: 0 }] } },
    },
  });
  const stats = summarizeBattles([row]);
  assert.equal(row.left, 1);
  assert.equal(stats.rate, "0.0");
  assert.equal(stats.right.average, null);
  assert.equal(stats.right.intact, null);
  assert.equal(summarizeBattles([readBattle({ code: 400340 })]).rate, null);
});

test("formation preserves empty slots, excludes bench heroes and accepts ID or object team values", () => {
  const heroes = {
    101: { heroId: 101, level: 300 },
    102: { heroId: 102 },
    103: { heroId: 103 },
  };
  const roster = activeHeroes({
    heroes,
    battleTeam: { 0: 101, 1: 0, 4: { heroId: 103 } },
  });
  const grid = formation(roster);
  assert.deepEqual(
    grid.map((h) => h?.heroId ?? null),
    [101, null, null, null, 103],
  );
  assert.equal(grid[0].level, 300);
  assert.equal(heroes[101].battleTeamSlot, undefined);
  assert.equal(
    activeHeroes({ heroes: [{ battleTeamSlot: -1 }, { battleTeamSlot: 4 }] })
      .length,
    1,
  );
});
