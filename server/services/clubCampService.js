import fs from "fs";
import path from "path";
import campDb from "../utils/clubCampDb.js";
import accountDb from "../utils/db.js";
import { config } from "../config/index.js";
import { decodeUploadFilename } from "../utils/filenameEncoding.js";
import { LINEUP_RULES, getLineupType } from "../shared/lineupRules.js";
import {
  GameWebSocketClient,
  buildGameWsUrl,
  transformBinToToken,
} from "../utils/gameWebSocket.js";
const CAMP_MEMBER_BIN_DIR = path.join(config.clubCampDataDir, "member-bin");
fs.mkdirSync(CAMP_MEMBER_BIN_DIR, { recursive: true });
const CAMP_MASTER_BIN_DIR = config.clubCampMasterBinDir;
const MAX_DAILY_CAMP_WINS = 5;
const DEFAULT_CAMP_DATA_REFRESH_RETRIES = 3;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const LINEUP_NAMES = new Set([...LINEUP_RULES.map((rule) => rule.name), "其他"]);
const normalizeForbiddenLineups = (value) => Array.isArray(value)
  ? [...new Set(value.filter((name) => LINEUP_NAMES.has(name)))]
  : [];
const normalizeFormation = (value, fallback = 1) => {
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 && number <= 6 ? number : fallback;
};

const parseJson = (value, fallback = null) => {
  try {
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
};
const normalizeTime = (value, fallback = "12:00") => {
  const m = String(value || "").match(/^(\d{1,2}):(\d{1,2})$/);
  if (!m) return fallback;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h >= 0 && h < 24 && min >= 0 && min < 60
    ? `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`
    : fallback;
};
const resolveBin = (raw) => {
  if (!raw) return "";
  if (fs.existsSync(raw)) return raw;
  const name = path.basename(raw);
  return (
    [
      path.join(CAMP_MEMBER_BIN_DIR, name),
      path.join(CAMP_MASTER_BIN_DIR, name),
    ].find(fs.existsSync) || ""
  );
};
const mapConfig = (row) => ({
  enabled: row.enabled === 1,
  campTime: normalizeTime(row.camp_time),
  maxDailyAttacks: Math.max(
    1,
    Math.min(10, Number(row.max_daily_attacks || 10)),
  ),
  attackDelayMs: Math.max(
    300,
    Math.min(5000, Number(row.attack_delay_ms || 800)),
  ),
  attackPet: row.attack_pet === 1,
  maxDataRefreshRetries: Number(row.max_data_refresh_retries ?? DEFAULT_CAMP_DATA_REFRESH_RETRIES),
  claimTasks: row.claim_tasks !== 0,
  updatedAt: row.updated_at,
});
const mapMember = (row) => ({
  id: row.id,
  roleId: String(row.role_id),
  name: row.name,
  avatar: row.avatar || "",
  power: Number(row.power || 0),
  position: Number(row.position || 0),
  boundBinName: decodeUploadFilename(row.bound_bin_name),
  boundBinPath: row.bound_bin_path || "",
  isActive: row.is_active === 1,
  campEnabled: row.camp_enabled !== 0,
  lastCampAt: row.last_camp_at || "",
  lastCampStatus: row.last_camp_status || "",
  campFormation: normalizeFormation(row.camp_formation),
  campRoleType: row.camp_role_type || "normal",
  campForbiddenLineups: normalizeForbiddenLineups(parseJson(row.camp_forbidden_lineups, [])),
});

const mapClubInfo = (row) => ({
  clubId: row?.club_id || "",
  clubName: row?.club_name || "",
  clubAvatar: row?.club_avatar || "",
  leaderRoleId: row?.leader_role_id || "",
  leaderName: row?.leader_name || "",
  updatedAt: row?.updated_at || "",
});

const getConfigRow = () =>
  campDb.prepare("SELECT * FROM club_camp_config WHERE id = 1").get();
const normalizeMemberSnapshot = (member, index) => ({
  roleId: String(member?.roleId || member?.role_id || member?.id || ""),
  name: String(member?.name || member?.nickname || member?.roleName || `member_${index + 1}`),
  avatar: member?.avatar || member?.headImg || member?.head || member?.icon || "",
  power: Number(member?.power || member?.fightValue || 0),
  position: Number(member?.position || member?.duty || 0),
});
const buildCampSnapshot = (response) => {
  const info = response?.body?.info || response?.info || {};
  const members = Object.values(info.members || {})
    .map(normalizeMemberSnapshot)
    .filter((member) => member.roleId);
  const leaderRoleId = String(info.leaderRoleId || info.ownerRoleId || info.leaderId || info.ownerId || "");
  const leader = members.find((member) => member.roleId === leaderRoleId);
  return {
    clubId: String(info.id || info.legionId || info.clubId || ""),
    clubName: String(info.name || info.legionName || info.clubName || ""),
    clubAvatar: info.logo || info.avatar || info.head || info.icon || "",
    leaderRoleId,
    leaderName: leader?.name || String(info.leaderName || info.ownerName || ""),
    members,
    raw: info,
  };
};
const persistCampSnapshot = (snapshot) => {
  const now = new Date().toISOString();
  const tx = campDb.transaction(() => {
    campDb.prepare(`UPDATE club_camp_club_info SET club_id=?, club_name=?, club_avatar=?, leader_role_id=?, leader_name=?, raw_snapshot=?, updated_at=? WHERE id=1`)
      .run(snapshot.clubId, snapshot.clubName, snapshot.clubAvatar, snapshot.leaderRoleId, snapshot.leaderName, JSON.stringify(snapshot.raw || {}), now);
    campDb.prepare("UPDATE club_camp_members SET is_active=0, updated_at=?").run(now);
    const upsert = campDb.prepare(`INSERT INTO club_camp_members (role_id,name,avatar,power,position,is_active,camp_formation,created_at,updated_at) VALUES (?,?,?,?,?,1,1,?,?) ON CONFLICT(role_id) DO UPDATE SET name=excluded.name, avatar=excluded.avatar, power=excluded.power, position=excluded.position, is_active=1, updated_at=excluded.updated_at`);
    for (const member of snapshot.members) upsert.run(member.roleId, member.name, member.avatar, member.power, member.position, now, now);
  });
  tx();
};
const extractRoleIdFromName = (name = "") => String(name).match(/^bin-[^-]+-\d+-(\d+)-.+\.bin$/i)?.[1] || "";
const resolveAccountBin = (roleId, rows) => {
  const match = rows.find((row) => String(row.role_id || "") === String(roleId)) || rows.find((row) => extractRoleIdFromName(row.original_name || row.stored_name) === String(roleId));
  if (!match) return null;
  let filePath = match.file_path;
  if (!filePath || !fs.existsSync(filePath)) filePath = path.join(config.uploadDir, match.stored_name || "");
  return fs.existsSync(filePath) ? { path: filePath, name: decodeUploadFilename(match.original_name || match.stored_name) } : null;
};
const identifyBinRoleId = async (row, filePath) => {
  try {
    const token = await transformBinToToken(filePath, { timeoutMs: 15000 });
    const client = new GameWebSocketClient(buildGameWsUrl(token), { autoReconnect: false });
    try {
      await client.connect();
      const response = await client.sendWithPromise("role_getroleinfo", {}, 8000);
      const role = response?.body?.role || response?.role || response?.body || {};
      const identified = String(role.roleId || role.role_id || role.id || "");
      if (identified) accountDb.prepare("UPDATE bins SET role_id=? WHERE id=?").run(identified, row.id);
      return identified;
    } finally { client.disconnect(); }
  } catch { return ""; }
};
const bindAccountBins = async () => {
  const now = new Date().toISOString();
  const bins = accountDb.prepare("SELECT * FROM bins ORDER BY created_at DESC, id DESC").all();
  const rows = campDb.prepare("SELECT role_id FROM club_camp_members WHERE is_active=1").all();
  const update = campDb.prepare("UPDATE club_camp_members SET bound_bin_path=?, bound_bin_name=?, bound_at=?, updated_at=? WHERE role_id=?");
  const tx = campDb.transaction(() => { for (const row of rows) { const bin = resolveAccountBin(row.role_id, bins); if (bin) update.run(bin.path, bin.name, now, now, row.role_id); } });
  tx();
  const unmatched = campDb.prepare("SELECT role_id FROM club_camp_members WHERE is_active=1 AND (bound_bin_path IS NULL OR bound_bin_path='')").all();
  const unmatchedRoleIds = new Set(unmatched.map((member) => String(member.role_id)));
  // 已有身份的 BIN 不再登录；未知身份的 BIN 每次同步最多识别一次。
  for (const binRow of bins) {
    if (!unmatchedRoleIds.size) break;
    if (binRow.role_id || extractRoleIdFromName(binRow.original_name || binRow.stored_name)) continue;
    const filePath = binRow.file_path && fs.existsSync(binRow.file_path) ? binRow.file_path : path.join(config.uploadDir, binRow.stored_name || "");
    if (!fs.existsSync(filePath)) continue;
    const identified = await identifyBinRoleId(binRow, filePath);
    if (unmatchedRoleIds.delete(identified)) {
      update.run(filePath, decodeUploadFilename(binRow.original_name || binRow.stored_name), now, now, identified);
    }
  }
};
export const getClubCampConfig = () => ({
  ...mapConfig(getConfigRow()),
  masterBinName: decodeUploadFilename(getConfigRow()?.master_bin_name),
});
export const updateClubCampConfig = (data = {}) => {
  const current = getClubCampConfig();
  const maxDataRefreshRetries = data.maxDataRefreshRetries === undefined
    ? current.maxDataRefreshRetries
    : data.maxDataRefreshRetries;
  if (!Number.isInteger(maxDataRefreshRetries) || maxDataRefreshRetries < 0 || maxDataRefreshRetries > 20) {
    const error = new Error("数据变化重试次数必须为 0～20 的整数");
    error.status = 400;
    throw error;
  }
  const next = {
    enabled: data.enabled === undefined ? current.enabled : !!data.enabled,
    campTime: normalizeTime(data.campTime, current.campTime),
    maxDataRefreshRetries,
    maxDailyAttacks: Math.max(
      1,
      Math.min(10, Number(data.maxDailyAttacks ?? current.maxDailyAttacks)),
    ),
    attackDelayMs: Math.max(
      300,
      Math.min(5000, Number(data.attackDelayMs ?? current.attackDelayMs)),
    ),
    attackPet:
      data.attackPet === undefined ? current.attackPet : !!data.attackPet,
    claimTasks:
      data.claimTasks === undefined ? current.claimTasks : !!data.claimTasks,
  };
  const now = new Date().toISOString();
  campDb
    .prepare(
      `UPDATE club_camp_config SET enabled=?, camp_time=?, max_daily_attacks=?, attack_delay_ms=?, max_data_refresh_retries=?, attack_pet=?, claim_tasks=?, updated_at=? WHERE id=1`,
    )
    .run(
      next.enabled ? 1 : 0,
      next.campTime,
      next.maxDailyAttacks,
      next.attackDelayMs,
      next.maxDataRefreshRetries,
      next.attackPet ? 1 : 0,
      next.claimTasks ? 1 : 0,
      now,
    );
  return getClubCampConfig();
};

const readCampMembers = () =>
  campDb
    .prepare(
      `SELECT * FROM club_camp_members WHERE is_active=1 ORDER BY power DESC, id ASC`,
    )
    .all()
    .map(mapMember);

export const getClubCampMembers = () => {
  return readCampMembers();
};

export const setClubCampMembersEnabled = (enabled) => {
  if (typeof enabled !== "boolean") {
    const error = new Error("campEnabled must be a boolean");
    error.status = 400;
    throw error;
  }
  campDb.prepare("UPDATE club_camp_members SET camp_enabled=?, updated_at=? WHERE is_active=1")
    .run(enabled ? 1 : 0, new Date().toISOString());
  return readCampMembers();
};

export const getClubCampClubInfo = () => {
  return mapClubInfo(
    campDb.prepare("SELECT * FROM club_camp_club_info WHERE id=1").get(),
  );
};

export const updateClubCampMember = (id, data = {}) => {
  const row = campDb
    .prepare("SELECT * FROM club_camp_members WHERE id=?")
    .get(id);
  if (!row) {
    const e = new Error("member not found");
    e.status = 404;
    throw e;
  }
  const fields = [];
  const values = [];
  if (data.campEnabled !== undefined) {
    fields.push("camp_enabled=?");
    values.push(data.campEnabled ? 1 : 0);
  }
  if (data.campFormation !== undefined) {
    const formation = normalizeFormation(data.campFormation, 0);
    if (!formation) {
      const error = new Error("出战阵容必须为 1～6");
      error.status = 400;
      throw error;
    }
    fields.push("camp_formation=?");
    values.push(formation);
  }
  if (data.campRoleType !== undefined) {
    fields.push("camp_role_type=?");
    values.push(data.campRoleType === "main" ? "main" : "normal");
  }
  if (data.campForbiddenLineups !== undefined) {
    if (!Array.isArray(data.campForbiddenLineups)) {
      const error = new Error("禁止挑战阵容必须为数组");
      error.status = 400;
      throw error;
    }
    fields.push("camp_forbidden_lineups=?");
    values.push(JSON.stringify(normalizeForbiddenLineups(data.campForbiddenLineups)));
  }
  if (!fields.length) return mapMember(row);
  fields.push("updated_at=?");
  values.push(new Date().toISOString(), id);
  campDb
    .prepare(`UPDATE club_camp_members SET ${fields.join(",")} WHERE id=?`)
    .run(...values);
  return mapMember(
    campDb.prepare("SELECT * FROM club_camp_members WHERE id=?").get(id),
  );
};

const getRows = (roleIds) => {
  let sql = `SELECT * FROM club_camp_members WHERE is_active=1 AND bound_bin_path IS NOT NULL AND bound_bin_path!=''`;
  const params = [];
  if (Array.isArray(roleIds) && roleIds.length) {
    sql += ` AND role_id IN (${roleIds.map(() => "?").join(",")})`;
    params.push(...roleIds.map(String));
  }
  return campDb.prepare(`${sql} ORDER BY power DESC, id ASC`).all(...params);
};
const withClient = async (binPath, fn) => {
  let client;
  try {
    const resolved = resolveBin(binPath);
    if (!resolved) throw new Error("BIN 文件不存在");
    const token = await transformBinToToken(resolved, { timeoutMs: 15000 });
    client = new GameWebSocketClient(buildGameWsUrl(token), { autoReconnect: false });
    await client.connect();
  } catch (error) {
    client?.disconnect();
    const failure = new Error(`BIN 登录失败，已跳过：${error.message}`);
    failure.code = "CAMP_BIN_LOGIN_FAILED";
    throw failure;
  }
  try {
    return await fn(client);
  } finally {
    client.disconnect();
  }
};
const SHANGHAI_TIME_ZONE = "Asia/Shanghai";
const getShanghaiParts = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: SHANGHAI_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(
    parts.filter(({ type }) => type !== "literal").map(({ type, value }) => [type, value]),
  );
};
const shanghaiDateKey = (date = new Date()) => {
  const { year, month, day } = getShanghaiParts(date);
  return `${year}-${month}-${day}`;
};
const todayKey = (date) => {
  const { year, month, day } = getShanghaiParts(date);
  return `${year.slice(-2)}${month}${day}`;
};
const difficulty = (cnt) => (cnt >= 4 ? "烈狱" : cnt === 3 ? "困难" : "普通");
const rankTarget = (a, b) =>
  Number(a.challengeCnt || 0) - Number(b.challengeCnt || 0) ||
  Number(a.nodeId) - Number(b.nodeId);
const extractTeam = (preset, formation) => {
  preset = preset?.body || preset;
  const root =
    preset?.presetTeamInfo?.presetTeamInfo || preset?.presetTeamInfo || {};
  const data = root[String(formation)]?.teamInfo || {};
  return Object.fromEntries(
    Object.entries(data)
      .map(([pos, hero]) => [pos, Number(hero?.heroId ?? hero?.id)])
      .filter(([, id]) => id),
  );
};
const fetchTargetLineup = async (client, targetId) => {
  let response;
  try {
    response = await client.sendWithPromise("club_gettargetteam", { targetId }, 4000);
  } catch {
    response = await client.sendWithPromise("role_gettargetteam", { targetId }, 4000);
  }
  const body = response?.body || response;
  const battleTeam = body?.roleBattleTeam?.battleTeam || body?.teamInfo?.team;
  const heroes = Object.values(battleTeam || {})
    .map((hero) => ({ heroId: hero?.heroId || hero?.id }))
    .filter((hero) => hero.heroId);
  return heroes.length ? getLineupType(heroes) : "未知";
};
const writeMemberState = (roleId, status) =>
  campDb
    .prepare(
      "UPDATE club_camp_members SET last_camp_at=?, last_camp_status=?, updated_at=? WHERE role_id=?",
    )
    .run(
      new Date().toISOString(),
      status,
      new Date().toISOString(),
      String(roleId),
    );
const createLog = (runType, status, message, detail) =>
  campDb
    .prepare(
      "INSERT INTO club_camp_run_logs(run_type,status,message,detail,created_at) VALUES(?,?,?,?,?)",
    )
    .run(
      runType,
      status,
      message,
      detail ? JSON.stringify(detail) : null,
      new Date().toISOString(),
    );

const createMemberEntry = (row) => ({
    roleId: String(row.role_id),
    name: row.name,
    attacks: 0,
    wins: 0,
    losses: 0,
    todayAttacks: 0,
    todayWins: 0,
    maxDailyWins: MAX_DAILY_CAMP_WINS,
    formation: 0,
    forbiddenLineups: normalizeForbiddenLineups(parseJson(row.camp_forbidden_lineups, [])),
    pet: false,
    claimedTasks: 0,
    skippedReason: "",
    errors: [],
    targets: [],
    deferred: false,
    queueReturns: 0,
  });

const runMember = async (row, cfg, now, state) => {
  const entry = state.entry;
  entry.forbiddenLineups = normalizeForbiddenLineups(parseJson(row.camp_forbidden_lineups, []));
  entry.deferred = false;
  entry.skippedReason = "";
  if (row.camp_enabled === 0) {
    entry.skippedReason = "camp disabled";
    return entry;
  }
  await withClient(row.bound_bin_path, async (client) => {
    const [info, role, preset] = await Promise.all([
      client.sendWithPromise("club_getinfo", {}, 10000),
      client.sendWithPromise("role_getroleinfo", {}, 10000),
      client.sendWithPromise("presetteam_getinfo", {}, 10000),
    ]);
    const formation = normalizeFormation(row.camp_formation);
    entry.formation = formation;
    const team = extractTeam(preset, formation);
    if (!Object.keys(team).length)
      throw new Error(`formation ${formation} is empty`);
    const teamSetParams = {
      lordWeaponId: (role?.body || role)?.role?.lordWeaponId || 0,
      petUId: "",
      battleTeam: team,
    };
    let fresh = info?.body || info;
    const dayKey = todayKey(now);
    let attacks = Math.max(entry.todayAttacks, Number(fresh?.siege?.attackMap?.[dayKey]?.attackCnt || 0));
    let wins = Math.max(entry.todayWins, Number(fresh?.siege?.attackMap?.[dayKey]?.aSuccessCnt || 0));
    entry.todayAttacks = attacks;
    entry.todayWins = wins;
    const maxAttacks = Math.max(
      1,
      Math.min(10, Number(cfg.maxDailyAttacks || 10)),
    );
    const forbidden = new Set(entry.forbiddenLineups);
    const lineupCache = state.lineupCache ||= new Map();
    const blockedTargets = state.blockedTargets ||= new Set();
    let dataRefreshRetries = 0;
    const refreshCampInfo = async () => {
      const refreshed = await client.sendWithPromise("club_getinfo", {}, 10000);
      fresh = refreshed?.body || refreshed;
      const daily = fresh?.siege?.attackMap?.[dayKey] || {};
      attacks = Math.max(attacks, Number(daily.attackCnt || 0));
      wins = Math.max(wins, Number(daily.aSuccessCnt || 0));
      entry.todayAttacks = attacks;
      entry.todayWins = wins;
    };
    const getTargetLineup = async (target) => {
      const key = String(target.roleId);
      if (!lineupCache.has(key)) {
        lineupCache.set(key, fetchTargetLineup(client, target.roleId).catch((error) => {
          entry.errors.push(`目标 ${key} 阵容识别失败：${error.message}`);
          return "未知";
        }));
      }
      return lineupCache.get(key);
    };
    while (attacks < maxAttacks && wins < MAX_DAILY_CAMP_WINS) {
      const opponents = Object.values(fresh?.club?.oppoMap || {});
      const targets = [];
      for (const opponent of opponents)
        for (const [nodeId, defender] of Object.entries(
          opponent?.defenders || {},
        )) {
          const cnt = Number(defender?.challengeCnt || 0);
          const allowed = row.camp_role_type === "main"
            ? cnt === 4
            : cnt >= 0 && cnt <= 3;
          if (!defender?.defeated && allowed)
            targets.push({
              ...defender,
              nodeId: Number(nodeId),
              opponentName: opponent.name || "",
            });
        }
      const allowedTargets = targets.filter((target) => !blockedTargets.has(String(target.roleId)));
      if (forbidden.size) {
        // Use the same five-player batches as the frontend lineup display.
        for (let offset = 0; offset < allowedTargets.length; offset += 5) {
          await Promise.all(allowedTargets.slice(offset, offset + 5).map(async (target) => {
            target.lineupType = await getTargetLineup(target);
          }));
        }
      }
      let attackTargets = allowedTargets;
      if (forbidden.size && allowedTargets.length) {
        // Unknown lineups cannot be safely checked against the player's bans.
        attackTargets = allowedTargets.filter((target) => target.lineupType !== "未知" && !forbidden.has(target.lineupType));
        if (!attackTargets.length) {
          entry.skippedReason = "no allowed lineup";
          entry.deferred = row.camp_role_type === "main";
          state.log(entry.deferred ? "waiting" : "skipped", `排除禁止阵容（${entry.forbiddenLineups.join("、")}）及无法识别的阵容后，无可挑战目标${entry.deferred ? "，等待后续目标" : "，结束本轮挑战"}`);
          break;
        }
      }
      attackTargets.sort(rankTarget);
      const target = attackTargets[0];
      if (!target) {
        entry.deferred = row.camp_role_type === "main" && !targets.length;
        entry.skippedReason = entry.deferred ? "no hell target" : "no available target";
        if (!entry.deferred) {
          state.log("skipped", targets.length
            ? "可选对手均已连续输两次，暂无其他目标，结束本轮挑战"
            : "没有符合难度要求的目标，结束本轮挑战");
        }
        break;
      }
      const before = Number(target.challengeCnt || 0);
      target.lineupType = await getTargetLineup(target);
      let result;
      try {
        result = await client.sendWithPromise(
          "club_attack",
          {
            nodeId: target.nodeId,
            targetId: target.roleId,
            challengeCnt: before,
            failCnt: Number(target.failCnt || 0),
            useItem: false,
            teamSetParams,
          },
          10000,
        );
      } catch (error) {
        if (Number(error?.code) !== 13000070 && !String(error?.message || "").includes("[13000070]")) throw error;
        if (dataRefreshRetries >= cfg.maxDataRefreshRetries) {
          if (cfg.maxDataRefreshRetries === 0) throw error;
          throw new Error(`[13000070] 营地数据持续变化，刷新重试 ${cfg.maxDataRefreshRetries} 次后仍失败，停止当前玩家`);
        }
        dataRefreshRetries += 1;
        state.log("warning", `营地数据已变化，刷新后重新选择目标（${dataRefreshRetries}/${cfg.maxDataRefreshRetries}）`, {
          targetRoleId: String(target.roleId),
        });
        await sleep(Math.max(cfg.attackDelayMs, 500) * dataRefreshRetries);
        await refreshCampInfo();
        lineupCache.clear();
        continue;
      }
      dataRefreshRetries = 0;
      const battle = result?.body || result;
      const win = battle?.battleData?.result?.accept?.ext?.curHP === 0;
      entry.attacks += 1;
      attacks += 1;
      if (win) wins += 1;
      entry.todayAttacks = attacks;
      entry.todayWins = wins;
      win ? (entry.wins += 1) : (entry.losses += 1);
      const targetKey = String(target.roleId);
      if (win) {
        state.lastLossTarget = "";
        state.consecutiveLosses = 0;
      } else {
        state.consecutiveLosses = state.lastLossTarget === targetKey ? state.consecutiveLosses + 1 : 1;
        state.lastLossTarget = targetKey;
        if (state.consecutiveLosses >= 2) {
          blockedTargets.add(targetKey);
          state.log("warning", `连续两次输给 ${target.name || targetKey}（${targetKey}），更换对手，本轮不再挑战该玩家`, { targetRoleId: targetKey });
        }
      }
      entry.targets.push({
        roleId: String(target.roleId),
        name: target.name,
        difficulty: difficulty(before),
        lineupType: target.lineupType,
        challengeCnt: before,
        win,
      });
      await sleep(cfg.attackDelayMs);
      await refreshCampInfo();
    }
    if (wins >= MAX_DAILY_CAMP_WINS) {
      entry.skippedReason = "daily win limit reached";
    } else if (attacks >= maxAttacks) {
      entry.skippedReason = "daily attack limit reached";
    }
    if (entry.deferred) return;
    if (cfg.attackPet && !state.petAttempted) {
      state.petAttempted = true;
      try {
        const petResult = await client.sendWithPromise(
          "club_attackmonster",
          { useItem: false, teamSetParams },
          10000,
        );
        entry.pet = true;
        entry.petWin = petResult?.battleData?.result?.accept?.ext?.curHP === 0;
      } catch (e) {
        entry.errors.push(`pet: ${e.message}`);
      }
    }
    if (cfg.claimTasks && !state.tasksClaimed) {
      state.tasksClaimed = true;
      for (const confId of [1, 2, 3, 4]) {
        try {
          await client.sendWithPromise("club_taskclaim", { confId }, 6000);
          entry.claimedTasks += 1;
        } catch {}
      }
    }
  });
  return entry;
};

export const runClubCamp = async ({
  roleIds,
  runType = "camp",
  now = new Date(),
} = {}) => {
  const cfg = getClubCampConfig();
  const rows = getRows(roleIds);
  const queue = rows.map((row) => row.id);
  const states = new Map();
  const detail = [];
  const readQueuedMember = (id) => campDb.prepare("SELECT * FROM club_camp_members WHERE id=?").get(id);
  const getState = (row) => {
    const key = String(row.role_id);
    if (!states.has(key)) {
      const entry = createMemberEntry(row);
      detail.push(entry);
      states.set(key, {
        entry,
        log: (status, message, extra = {}) => createLog(runType, status, `${row.name}：${message}`, {
          roleId: key,
          name: row.name,
          todayAttacks: entry.todayAttacks,
          todayWins: entry.todayWins,
          ...extra,
        }),
      });
    }
    return states.get(key);
  };
  while (queue.length) {
    // Apply changes to players still waiting in the queue.
    const current = readQueuedMember(queue.shift());
    if (!current || current.is_active !== 1) continue;
    const state = getState(current);
    try {
      const item = await runMember(current, cfg, now, state);
      if (item.deferred) {
        const normalWaiting = queue.some((id) => {
          const member = readQueuedMember(id);
          return member?.is_active === 1 && member.camp_enabled !== 0 && member.camp_role_type !== "main";
        });
        if (normalWaiting) {
          item.queueReturns += 1;
          queue.push(current.id);
          state.log("waiting", "暂无可挑战的烈狱目标，移到队尾，等待普通玩家挑战后再检查");
        } else {
          item.deferred = false;
          if (item.skippedReason === "no allowed lineup") {
            state.log("skipped", "没有未被禁止的烈狱目标，且无普通玩家等待，结束本轮挑战");
            writeMemberState(current.role_id, "skipped");
            continue;
          }
          state.log("skipped", "暂无烈狱目标，队列仅剩母猪玩家，停止本轮排队");
          writeMemberState(current.role_id, "skipped");
          for (const id of queue) {
            const member = readQueuedMember(id);
            if (!member || member.is_active !== 1 || member.camp_enabled === 0 || member.camp_role_type !== "main") continue;
            const pending = getState(member);
            pending.entry.deferred = false;
            pending.entry.skippedReason = "no hell target";
            pending.log("skipped", "暂无烈狱目标，队列仅剩母猪玩家，结束本轮挑战");
            writeMemberState(member.role_id, "skipped");
          }
          queue.length = 0;
        }
      } else if (item.skippedReason !== "camp disabled") {
        writeMemberState(current.role_id, item.errors.length ? "partial" : item.skippedReason === "no allowed lineup" ? "skipped" : "success");
      }
    } catch (e) {
      const loginFailed = e.code === "CAMP_BIN_LOGIN_FAILED";
      state.entry.deferred = false;
      state.entry.skippedReason = loginFailed ? "bin login failed" : "";
      state.entry.errors.push(e.message);
      state.log(loginFailed ? "skipped" : "failed", e.message);
      writeMemberState(current.role_id, loginFailed ? "skipped" : "failed");
    }
    await sleep(500);
  }
  const failed = detail.filter((item) => item.errors?.length).length;
  const summary = {
    totalMembers: rows.length,
    failedMembers: failed,
    skippedMembers: detail.filter((item) => item.skippedReason === "bin login failed").length,
    noMatchMembers: detail.filter((item) => item.skippedReason === "no allowed lineup").length,
    waitingHellMembers: detail.filter((item) => item.skippedReason === "no hell target").length,
    attacks: detail.reduce((n, i) => n + (i.attacks || 0), 0),
    detail,
  };
  createLog(
    runType,
    failed ? "partial" : "success",
    `营地执行完成：挑战 ${summary.attacks} 次，BIN 登录失败 ${summary.skippedMembers} 人，无允许阵容 ${summary.noMatchMembers} 人，无烈狱目标 ${summary.waitingHellMembers} 人`,
    summary,
  );
  return summary;
};
export const getClubCampLogs = (limit = 50) =>
  campDb
    .prepare("SELECT * FROM club_camp_run_logs ORDER BY id DESC LIMIT ?")
    .all(Math.max(1, Math.min(200, Number(limit) || 50)))
    .map((row) => ({
      id: row.id,
      runType: row.run_type,
      status: row.status,
      message: row.message,
      detail: parseJson(row.detail),
      createdAt: row.created_at,
    }));
export const getDueClubCampMembers = (now = new Date()) => {
  const cfg = getClubCampConfig();
  if (!cfg.enabled) return [];
  const { hour, minute } = getShanghaiParts(now);
  const hhmm = `${hour}:${minute}`;
  const today = shanghaiDateKey(now);
  return getRows().filter(
    (row) =>
      row.camp_enabled !== 0 &&
      normalizeTime(cfg.campTime) === hhmm &&
      (!row.last_camp_at ||
        shanghaiDateKey(new Date(row.last_camp_at)) !== today),
  );
};

export const uploadClubCampMasterBin = async (file) => {
  if (!file) { const error = new Error("master bin file is required"); error.status = 400; throw error; }
  const originalName = path.basename(decodeUploadFilename(file.originalname) || "master.bin").replace(/[<>:"/\\|?*\x00-\x1F]/g, "_");
  const destination = path.join(CAMP_MASTER_BIN_DIR, `master_${Date.now()}_${originalName}`);
  fs.renameSync(file.path, destination);
  const now = new Date().toISOString();
  const current = getConfigRow();
  let snapshot;
  try {
    snapshot = await withClient(destination, async (client) => buildCampSnapshot(await client.sendWithPromise("legion_getinfo", {}, 10000)));
    campDb.transaction(() => {
      persistCampSnapshot(snapshot);
      campDb.prepare("UPDATE club_camp_config SET master_bin_path=?, master_bin_name=?, updated_at=? WHERE id=1").run(destination, originalName, now);
    })();
  } catch (error) {
    fs.rmSync(destination, { force: true });
    throw error;
  }
  if (current?.master_bin_path && current.master_bin_path !== destination) {
    const previousPath = resolveBin(current.master_bin_path);
    if (previousPath) fs.rmSync(previousPath, { force: true });
  }
  await bindAccountBins();
  return { config: getClubCampConfig(), clubInfo: mapClubInfo(campDb.prepare("SELECT * FROM club_camp_club_info WHERE id=1").get()), memberTotal: snapshot.members.length };
};

export const syncClubCampMembers = async () => {
  const cfg = getConfigRow();
  if (!cfg?.master_bin_path || !fs.existsSync(cfg.master_bin_path)) { const error = new Error("master bin is not configured"); error.status = 400; throw error; }
  const snapshot = await withClient(cfg.master_bin_path, async (client) => buildCampSnapshot(await client.sendWithPromise("legion_getinfo", {}, 10000)));
  persistCampSnapshot(snapshot);
  await bindAccountBins();
  return { total: snapshot.members.length, clubInfo: mapClubInfo(campDb.prepare("SELECT * FROM club_camp_club_info WHERE id=1").get()), members: readCampMembers() };
};
