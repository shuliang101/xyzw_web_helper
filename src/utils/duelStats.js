// A missing result is not a loss. Keep missing HP and round data out of aggregates.
function casualties(side) {
  const heroes = Object.values(side?.teamInfo ?? {}).filter(Boolean);
  if (
    !heroes.length ||
    heroes.some((hero) => hero.hp == null || !Number.isFinite(Number(hero.hp)))
  )
    return null;
  return heroes.filter((hero) => Number(hero.hp) <= 0).length;
}

export function readBattle(response) {
  const battle = response?.battleData ?? response?.body?.battleData;
  const result = battle?.result;
  const win = result?.isWin;
  const draw = result?.isDraw === true || result?.isDraw === 1;
  if (!draw && ![true, false, 1, 0].includes(win)) return { outcome: "error" };
  const rounds = Number(result.roundCount ?? result.round ?? battle.roundCount);
  return {
    outcome: draw ? "draw" : win ? "win" : "loss",
    rounds: Number.isSafeInteger(rounds) && rounds > 0 ? rounds : null,
    left: casualties(result.sponsor),
    right: casualties(result.accept),
  };
}

export function summarizeBattles(rows) {
  const valid = rows.filter((row) => row.outcome !== "error");
  function side(key, outcome) {
    const wins = valid.filter((row) => row.outcome === outcome);
    const known = wins.filter((row) => row.rounds != null);
    const tracked = valid.filter((row) => row[key] != null);
    return {
      wins: wins.length,
      intact: wins.some((row) => row[key] == null)
        ? null
        : wins.filter((row) => row[key] === 0).length,
      average: known.length
        ? (
            known.reduce((sum, row) => sum + row.rounds, 0) / known.length
          ).toFixed(1)
        : null,
      casualties: tracked.length
        ? (
            (100 * tracked.filter((row) => row[key] > 0).length) /
            tracked.length
          ).toFixed(1)
        : null,
    };
  }
  const left = side("left", "win"),
    right = side("right", "loss");
  return {
    left,
    right,
    valid: valid.length,
    errors: rows.length - valid.length,
    draws: valid.length - left.wins - right.wins,
    rate: valid.length ? ((100 * left.wins) / valid.length).toFixed(1) : null,
  };
}

// The current formation can be a slot-to-ID map or contain full hero records.
export function activeHeroes(role) {
  const heroes = Object.values(role?.heroes ?? {}).filter(Boolean);
  const team = Object.entries(role?.battleTeam ?? {});
  if (!team.length)
    return heroes.filter((hero) =>
      hero.battleTeamSlot == null
        ? heroes.length <= 5
        : hero.battleTeamSlot >= 0 && hero.battleTeamSlot < 5,
    );
  return team.flatMap(([slot, entry]) => {
    const id = entry?.heroId ?? entry?.id ?? entry;
    if (!Number(id) || Number(slot) < 0 || Number(slot) > 4) return [];
    const hero =
      role.heroes?.[id] ?? heroes.find((h) => String(h.heroId) === String(id));
    return [
      {
        ...(typeof entry === "object" ? entry : {}),
        ...hero,
        heroId: id,
        battleTeamSlot: Number(slot),
      },
    ];
  });
}

export function formation(heroes = []) {
  const slots = Array(5).fill(null);
  const unplaced = [];
  for (const hero of heroes) {
    const slot = hero.battleTeamSlot ?? hero.heroSort;
    if (slot == null) unplaced.push(hero);
    else if (slot >= 0 && slot < 5 && !slots[slot]) slots[slot] = hero;
  }
  return slots.map((hero) => hero ?? unplaced.shift() ?? null);
}
