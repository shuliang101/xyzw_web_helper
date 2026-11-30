const opponentConfigs = {
  18: { selectedCount: 720, label: "青铜" },
  19: { selectedCount: 720, label: "青铜" },
  20: { selectedCount: 400, label: "秘蓝" },
  21: { selectedCount: 400, label: "秘蓝" },
  22: { selectedCount: 120, label: "月宫" },
  23: { selectedCount: 120, label: "月宫" },
};

export const opponentTeamSize = 20;

export const getMonthlyGroupConfig = (warType) => opponentConfigs[warType] || null;

export const getRankNumber = (item, fallbackIndex = 0) =>
  Number(item?.rank || fallbackIndex + 1);

export const getOpponentTeamIndex = (rank, config) => {
  if (!config || !Number.isInteger(rank) || rank < 1 || rank > config.selectedCount) return null;
  const teamCount = config.selectedCount / opponentTeamSize;
  const segmentSize = teamCount * 2;
  const positionInSegment = ((rank - 1) % segmentSize) + 1;
  return positionInSegment <= teamCount
    ? positionInSegment
    : segmentSize - positionInSegment + 1;
};

export const getOpponentTeamRanks = (teamIndex, config) => {
  if (!config || !Number.isInteger(teamIndex) || teamIndex < 1 || teamIndex > config.selectedCount / opponentTeamSize) return [];
  const teamCount = config.selectedCount / opponentTeamSize;
  return Array.from({ length: opponentTeamSize }, (_, intervalIndex) => {
    const positionInInterval = intervalIndex % 2 === 1
      ? teamCount - teamIndex + 1
      : teamIndex;
    return intervalIndex * teamCount + positionInInterval;
  });
};

export const getCurrentMonthlyGroup = (items, warType, legionId) => {
  const config = getMonthlyGroupConfig(warType);
  if (!config) throw new Error("月赛分组仅支持青铜、秘蓝、月宫");
  if (!legionId) throw new Error("未识别到当前俱乐部ID，无法查询月赛分组");

  const currentLegionId = String(legionId);
  const rankItems = items.map((item, index) => ({
    ...item,
    id: item.id ?? item.legionId ?? item.legionID,
    rank: getRankNumber(item, index),
  }));
  const currentClub = rankItems.find((item) => String(item.id) === currentLegionId);
  if (!currentClub) throw new Error(`当前俱乐部不在前 ${config.selectedCount} 名月赛入选区间内`);

  const currentRank = currentClub.rank;
  const teamIndex = getOpponentTeamIndex(currentRank, config);
  if (!teamIndex) throw new Error(`当前俱乐部排名 ${currentRank} 不在前 ${config.selectedCount} 入选区间内`);

  const byRank = new Map(rankItems.map((item) => [item.rank, item]));
  const clubs = getOpponentTeamRanks(teamIndex, config).map((rank) => byRank.get(rank));
  if (clubs.some((club) => !club?.id)) throw new Error("月赛分组排行榜数据不完整，请重新查询");

  return { config, currentLegionId, currentRank, teamIndex, clubs };
};
