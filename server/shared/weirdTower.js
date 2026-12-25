// 前端自动任务与服务端定时任务共用。仅棋盘已满时允许合成后重试开箱。
export function towerErrorCode(error) {
  const match = String(error?.message ?? error).match(/^(?:服务器错误[:：]\s*|\[)(\d+)\b/);
  return Number(error?.code ?? match?.[1]);
}

// 现有活动周期，以北京时间周五中午为切换点，下一周周五不再开放。
export function isWeirdTowerOpen(now = Date.now()) {
  const elapsed = now - Date.parse('2025-12-12T12:00:00+08:00');
  const day = 86400000;
  return elapsed >= 0 && elapsed % (21 * day) < 6.5 * day;
}

// Reward names/descriptions for merge-progress tasks, keyed by task level
// (last two digits of taskId). Used for log messages only.
const mergeRewardMapping = {
  2: { name: "短裙手套", reward: "10随机红色碎片" },
  3: { name: "拽拽菜篮", reward: "2黄金鱼竿" },
  4: { name: "狂野菜板", reward: "2招募令" },
  5: { name: "大胃锅", reward: "2珍珠" },
  6: { name: "幽影茶壶", reward: "5皮肤币" },
  7: { name: "愤怒面包机", reward: "2珍珠" },
  8: { name: "惊讶榨汁机", reward: "1四圣宝珠碎片" },
  9: { name: "动感电饭锅", reward: "5000白玉" },
  10: { name: "迅捷烤炉", reward: "12珍珠" },
  11: { name: "至尊打蛋机", reward: "15彩玉" },
  12: { name: "完美烤炉", reward: "24珍珠" },
};

const delayMerge = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const readBoard = async (send) => {
  const info = await send("mergebox_getinfo");
  if (!info?.mergeBox) throw new Error("获取合成盒子信息失败");
  return info.mergeBox;
};

// 只忽略明确表示未达成或已经领取的响应。连接异常时无法确定请求结果。
const claimReward = async (send, cmd, params, timeout) => {
  try {
    await send(cmd, params, timeout);
    return true;
  } catch (error) {
    if (
      [700010, 700020, 3500020, 1000020, 12000116].includes(
        towerErrorCode(error),
      )
    )
      return false;
    throw error;
  }
};

const runMergeRound = async (send, log, board) => {
  const { taskMap = {}, taskClaimMap = {}, gridMap = {} } = board;
  let claimed = false;
  for (const [id, progress] of Object.entries(taskMap)) {
    if (!Number(progress) || Number(taskClaimMap[id])) continue;
    const success = await claimReward(
      send,
      "mergebox_claimmergeprogress",
      { actType: 1, taskId: Number(id) },
      2000,
    );
    if (!success) continue;
    const level = Number(id.slice(-2));
    const reward = mergeRewardMapping[level]?.reward;
    log(
      `领取合成奖励 ${reward ? `${level}级 ${reward}` : `任务${id}`}`,
      "success",
    );
    claimed = true;
    await delayMerge(500);
  }

  const groups = new Map();
  for (const [x, column] of Object.entries(gridMap)) {
    // 部分服务端以 "x:y" 为键直接存放格子。
    if (/^\d+:\d+$/.test(x)) {
      if (column?.gridItemId > 0 && !column.isLock) {
        const [gridX, gridY] = x.split(":").map(Number);
        const id = String(column.gridItemId);
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push({ gridX, gridY });
      }
      continue;
    }
    for (const [y, cell] of Object.entries(column)) {
      if (
        Number(cell?.gridConfId) !== 0 ||
        !(cell.gridItemId > 0) ||
        cell.isLock
      )
        continue;
      const id = String(cell.gridItemId);
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push({ gridX: Number(x), gridY: Number(y) });
    }
  }

  let merged = false;
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    // 合成到 8 级后，服务端一次处理整张棋盘。
    if (Number(taskMap["251212208"]) > 0) {
      await send("mergebox_automergeitem", { actType: 1 }, 10000);
      await delayMerge(1500);
      return { merged: true, claimed };
    }
    for (let i = 1; i < group.length; i += 2) {
      await send(
        "mergebox_mergeitem",
        { actType: 1, sourcePos: group[i - 1], targetPos: group[i] },
        1000,
      );
      merged = true;
      await delayMerge(300);
    }
  }
  return { merged, claimed };
};

const claimFreeEnergy = async (send, log, board) => {
  if (!(board.freeEnergy > 0)) return false;
  const success = await claimReward(send, "mergebox_claimfreeenergy");
  if (success) log(`领取免费道具 ${board.freeEnergy} 个`, "success");
  return success;
};

export const runMergeTask = async (send, log, useKeys) => {
  const maxRounds = useKeys ? 50 : 20;
  let totalUsed = 0;
  let mergeRounds = 0;
  let expectedCost = 0;
  if (useKeys) await claimFreeEnergy(send, log, await readBoard(send));

  for (let round = 1; round <= maxRounds; round++) {
    let full = false;
    if (useKeys) {
      const info = await send("evotower_getinfo", {});
      if (!info?.evoTower) throw new Error("获取怪异塔信息失败");
      const keys = Number(info.evoTower.lotteryLeftCnt ?? 0);
      if (!Number.isSafeInteger(keys) || keys < 0)
        throw new Error("钥匙数量异常");
      log(`第 ${round} 轮，剩余钥匙 ${keys}`);
      if (keys > 0) {
        const board = await readBoard(send);
        let cost = Number(board.costTotalCnt ?? 0);
        if (!Number.isSafeInteger(cost) || cost < expectedCost)
          throw new Error("累计用量尚未同步，停止开箱");
        for (let opened = 0; opened < keys; opened++) {
          const pos =
            cost < 2
              ? { gridX: 4, gridY: 5 }
              : cost < 102
                ? { gridX: 7, gridY: 3 }
                : { gridX: 6, gridY: 3 };
          try {
            await send("mergebox_openbox", { actType: 1, pos });
          } catch (error) {
            // 仅满格明确表示钥匙没有消耗。超时、断线或限流时不能重发。
            if (towerErrorCode(error) !== 12300040) throw error;
            full = true;
            log("棋盘已满，尝试合成腾位", "warning");
            break;
          }
          cost++;
          expectedCost = cost;
          totalUsed++;
          await delayMerge(500);
        }
      }
    }

    const board = await readBoard(send);
    const { merged, claimed } = await runMergeRound(send, log, board);
    if (merged) mergeRounds++;
    let toppedUp = false;
    if (useKeys) {
      if (await claimReward(send, "mergebox_claimcostprogress"))
        log("已领取累计消耗奖励", "success");
      if (full && !merged)
        throw new Error("棋盘已满且无可合成物品，仍有钥匙未使用");
      toppedUp = await claimFreeEnergy(send, log, board);
    }
    if (!merged && !claimed && !toppedUp) return { totalUsed, mergeRounds };
    await delayMerge(500);
  }
  throw new Error(`已达上限 ${maxRounds} 轮，任务尚未完成`);
};
