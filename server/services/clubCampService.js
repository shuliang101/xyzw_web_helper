import fs from "fs";
import path from "path";
import campDb from "../utils/clubCampDb.js";
import accountDb from "../utils/db.js";
import { config } from "../config/index.js";
import { decodeUploadFilename } from "../utils/filenameEncoding.js";
import { LINEUP_RULES, getLineupType } from "../shared/lineupRules.js";
import {
  CAMP_OPENING_TEXT,
  getShanghaiParts,
  getShanghaiWeekday,
  isCampOpen,
  isCampOpenHour,
  shanghaiDateKey,
} from "../shared/campSchedule.js";
import { recordClubCarRevivePillSample } from "./clubCarService.js";
import {
  GameWebSocketClient,
  buildGameWsUrl,
  transformBinToToken,
} from "../utils/gameWebSocket.js";
const CAMP_MEMBER_BIN_DIR = path.join(config.clubCampDataDir, "member-bin");
fs.mkdirSync(CAMP_MEMBER_BIN_DIR, { recursive: true });
const CAMP_MASTER_BIN_DIR = config.clubCampMasterBinDir;
const MAX_DAILY_CAMP_WINS = 5;
// 每排 5 个据点，第 1、3、5 排正中为统帅。
const COMMANDER_NODES = new Set([3, 13, 23]);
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
  const campTime = data.campTime === undefined
    ? current.campTime
    : normalizeTime(data.campTime, "");
  if (data.campTime !== undefined && (!campTime || !isCampOpenHour(Number(campTime.slice(0, 2))))) {
    throw Object.assign(new Error(`执行时间须在营地开放时段内（${CAMP_OPENING_TEXT}，最晚可设为 21:59）`), { status: 400 });
  }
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
    campTime,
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
  };
  const now = new Date().toISOString();
  campDb
    .prepare(
      `UPDATE club_camp_config SET enabled=?, camp_time=?, max_daily_attacks=?, attack_delay_ms=?, max_data_refresh_retries=?, attack_pet=?, claim_tasks=0, updated_at=? WHERE id=1`,
    )
    .run(
      next.enabled ? 1 : 0,
      next.campTime,
      next.maxDailyAttacks,
      next.attackDelayMs,
      next.maxDataRefreshRetries,
      next.attackPet ? 1 : 0,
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
const withClient = async (binPath, fn, log = () => {}) => {
  let client;
  const startedAt = Date.now();
  try {
    log("info", "开始 BIN 登录", { stage: "login", binName: path.basename(binPath || "") });
    const resolved = resolveBin(binPath);
    if (!resolved) throw new Error("BIN 文件不存在");
    const token = await transformBinToToken(resolved, { timeoutMs: 15000 });
    log("info", "BIN 认证成功，正在连接游戏服务器", { stage: "connect", elapsedMs: Date.now() - startedAt });
    client = new GameWebSocketClient(buildGameWsUrl(token), { autoReconnect: false });
    await client.connect();
    log("info", "游戏连接成功，开始初始化会话", { stage: "connect", elapsedMs: Date.now() - startedAt });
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
    log("info", "游戏连接已关闭", { stage: "disconnect", elapsedMs: Date.now() - startedAt });
  }
};
const todayKey = (date) => {
  const { year, month, day } = getShanghaiParts(date);
  return `${year.slice(-2)}${month}${day}`;
};
const difficulty = (cnt) => (cnt >= 4 ? "烈狱" : cnt === 3 ? "困难" : "普通");
const rankTarget = (a, b) =>
  Number(a.challengeCnt || 0) - Number(b.challengeCnt || 0) ||
  Number(a.nodeId) - Number(b.nodeId);
const readPreset = (response, formation) => {
  const root = (response?.body ?? response)?.presetTeamInfo;
  const teams = root?.presetTeamInfo ?? root;
  return {
    activeId: Number(root?.useTeamId ?? teams?.useTeamId),
    selected: teams?.[formation],
  };
};
const readBattleTeam = (selected, formation) => {
  const team = Object.fromEntries(
    Object.entries(selected?.teamInfo ?? {})
      .map(([slot, hero]) => [slot, Number(hero?.heroId ?? hero?.id)])
      .filter(([, id]) => id > 0),
  );
  if (!Object.keys(team).length) throw new Error(`阵容 ${formation} 没有武将`);
  return team;
};
const parseTargetLineup = (response) => {
  const body = response?.body || response;
  const battleTeam = body?.roleBattleTeam?.battleTeam || body?.teamInfo?.team;
  const heroes = Object.values(battleTeam || {})
    .map((hero) => ({ heroId: hero?.heroId || hero?.id }))
    .filter((hero) => hero.heroId);
  return heroes.length ? getLineupType(heroes) : "未知";
};
const fetchTargetLineup = async (client, targetId) => {
  let response;
  try {
    response = await client.sendWithPromise("club_gettargetteam", { targetId }, 4000);
  } catch {
    response = await client.sendWithPromise("role_gettargetteam", { targetId }, 4000);
  }
  return parseTargetLineup(response);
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
    skippedReason: "",
    errors: [],
    targets: [],
    deferred: false,
    queueReturns: 0,
  });

const initializeCampSession = async (client, log) => {
  log("info", "获取角色信息（role_getroleinfo）", { stage: "session", command: "role_getroleinfo" });
  const response = await client.sendWithPromise("role_getroleinfo", {}, 10000);
  const role = response?.body || response;
  const sources = [role?.role?.statistics, role?.statistics, role?.role?.statisticsTime, role?.statisticsTime];
  let lastLoginTime;
  for (const stats of sources) {
    for (const key of ["last:login:time", "lastLoginTime", "last_login_time"]) {
      const value = Number(typeof stats?.get === "function" ? stats.get(key) : stats?.[key]);
      if (Number.isFinite(value) && value > 0) {
        lastLoginTime = value;
        break;
      }
    }
    if (lastLoginTime !== undefined) break;
  }
  if (lastLoginTime === undefined) {
    throw new Error("营地会话初始化失败：角色信息缺少有效登录时间，无法同步 randomSeed");
  }
  // 与前端批量任务及普通后端任务使用相同的登录种子算法。
  let seed = (lastLoginTime | 0) ^ 2118920861;
  seed = ((seed << 16) | (seed >>> 16)) >>> 0;
  seed ^= 797788954;
  seed ^= 1513922175;
  try {
    log("info", "角色信息获取成功，开始同步 randomSeed（system_custom）", { stage: "session", command: "system_custom", lastLoginTime });
    await client.sendWithPromise("system_custom", { key: "randomSeed", value: seed >>> 0 }, 5000);
    log("info", "randomSeed 同步成功", { stage: "session", command: "system_custom" });
  } catch (error) {
    throw Object.assign(new Error(`营地会话初始化失败（同步 randomSeed）：${error.message}`), { campCommand: error.campCommand });
  }
  log("info", "初始化战斗数据（fight_startlevel）", { stage: "session", command: "fight_startlevel" });
  await client.sendWithPromise("fight_startlevel", {}, 10000);
  log("info", "战斗数据初始化成功，会话初始化完成", { stage: "session", command: "fight_startlevel" });
  return role;
};

const runMember = async (row, cfg, now, state) => {
  const entry = state.entry;
  entry.forbiddenLineups = normalizeForbiddenLineups(parseJson(row.camp_forbidden_lineups, []));
  entry.deferred = false;
  entry.skippedReason = "";
  const startedAt = Date.now();
  if (row.camp_enabled === 0) {
    entry.skippedReason = "camp disabled";
    state.log("skipped", "玩家已停用，跳过本次执行", { stage: "member" });
    return entry;
  }
  state.log("info", `开始执行：${row.camp_role_type === "main" ? "母猪玩家（烈狱）" : "普通玩家（普通、困难，跳过困难统帅）"}，出战阵容 ${normalizeFormation(row.camp_formation)}，禁止阵容：${entry.forbiddenLineups.join("、") || "无"}${entry.queueReturns ? `，第 ${entry.queueReturns} 次重新排队` : ""}`, { stage: "member", formation: normalizeFormation(row.camp_formation), forbiddenLineups: entry.forbiddenLineups, queueReturns: entry.queueReturns });
  await withClient(row.bound_bin_path, async (rawClient) => {
    // 单个游戏会话串行发送，避免准备/阵容扫描的并发命令共用旧 ack。
    let commandQueue = Promise.resolve();
    const client = {
      sendWithPromise(command, params = {}, timeout = 8000) {
        const request = commandQueue.then(() => this.executeCommand(command, params, timeout));
        commandQueue = request.catch(() => {});
        return request;
      },
      async executeCommand(command, params, timeout) {
        const commandStartedAt = Date.now();
        try {
          return await rawClient.sendWithPromise(command, params, timeout);
        } catch (error) {
          const safeParams = Object.fromEntries(["targetId", "nodeId", "challengeCnt", "failCnt", "useItem", "confId", "key"].filter(key => params[key] !== undefined).map(key => [key, params[key]]));
          state.log("error", `命令 ${command} 失败（耗时 ${Date.now() - commandStartedAt}ms）：${error.message}`, { stage: "command", command, params: safeParams, timeoutMs: timeout, elapsedMs: Date.now() - commandStartedAt, errorCode: error.code || String(error.message || "").match(/\[(\d+)\]/)?.[1] || null });
          error.campCommand = command;
          throw error;
        }
      },
    };
    // 必须先获取角色并完成种子同步，再发送营地和阵容命令，避免 200020。
    // 每次重新登录（包括重回队列）都要重新初始化，不能复用旧连接的种子。
    const role = await initializeCampSession(client, state.log);
    try {
      const stat = recordClubCarRevivePillSample({
        roleInfoResp: role,
        roleId: row.role_id,
        name: row.name,
        runType: state.runType,
      });
      entry.revivePillCount = stat.revivePillCount;
      entry.revivePillSampledAt = stat.sampledAt;
      state.log("info", `复活丹统计已更新：${stat.revivePillCount} 个`, { stage: "revive_pill", revivePillCount: stat.revivePillCount, sampledAt: stat.sampledAt });
    } catch (error) {
      entry.errors.push(`复活丹统计失败：${error.message}`);
      state.log("warning", `复活丹统计失败：${error.message}，继续营地挑战`, { stage: "revive_pill", error: error.message });
    }
    state.log("info", "读取营地状态及预设阵容（club_getinfo、presetteam_getinfo）", { stage: "prepare" });
    const [info, preset] = await Promise.all([
      client.sendWithPromise("club_getinfo", {}, 10000),
      client.sendWithPromise("presetteam_getinfo", {}, 10000),
    ]);
    const formation = normalizeFormation(row.camp_formation);
    entry.formation = formation;
    let { activeId, selected } = readPreset(preset, formation);
    let team = readBattleTeam(selected, formation);
    let activeRoleResponse = role;
    if (activeId !== formation) {
      state.log("info", `切换到出战阵容 ${formation}`, { stage: "formation", formation });
      await client.sendWithPromise("presetteam_saveteam", { teamId: formation }, 5000);
      await sleep(500);
      const refreshedPreset = await client.sendWithPromise("presetteam_getinfo", {}, 10000);
      ({ activeId, selected } = readPreset(refreshedPreset, formation));
      if (Number.isFinite(activeId) && activeId !== formation) {
        throw new Error(`阵容切换未生效，当前为阵容 ${activeId}，预期为阵容 ${formation}`);
      }
      team = readBattleTeam(selected, formation);
      activeRoleResponse = await client.sendWithPromise("role_getroleinfo", {}, 10000);
    }
    const activeRoleBody = activeRoleResponse?.body ?? activeRoleResponse;
    const activeRole = activeRoleBody?.role ?? activeRoleBody?.roleInfo ?? activeRoleBody;
    const petUId = selected?.petUId ?? selected?.pet?.petUId ?? selected?.pet?.uid ??
      activeRole?.petUId ?? activeRole?.pet?.petUId ?? activeRole?.pet?.uid ??
      activeRoleBody?.pet?.petUId ?? activeRole?.showPet?.petUId ?? activeRoleBody?.showPet?.petUId;
    const teamSetParams = {
      lordWeaponId: activeRole?.lordWeaponId ?? 0,
      petUId: petUId ? String(petUId) : "",
      battleTeam: team,
    };
    const heroLevels = Object.fromEntries(
      Object.values(team)
        .map((heroId) => [heroId, Number(activeRole?.heroes?.[heroId]?.level)])
        .filter(([, level]) => Number.isInteger(level) && level > 0),
    );
    let fresh = info?.body || info;
    const dayKey = todayKey(now);
    const matchDay = getShanghaiWeekday(now);
    let attacks = Math.max(entry.todayAttacks, Number(fresh?.siege?.attackMap?.[dayKey]?.attackCnt || 0));
    let wins = Math.max(entry.todayWins, Number(fresh?.siege?.attackMap?.[dayKey]?.aSuccessCnt || 0));
    entry.todayAttacks = attacks;
    entry.todayWins = wins;
    state.hasDailyStats = true;
    const maxAttacks = Math.max(
      1,
      Math.min(10, Number(cfg.maxDailyAttacks || 10)),
    );
    const heroSummary = Object.values(team).map((heroId) =>
      heroLevels[heroId] ? `${heroId}(${heroLevels[heroId]} 级)` : String(heroId),
    );
    state.log("info", `准备完成：阵容 ${formation}，武将 ${heroSummary.join("、")}，${teamSetParams.petUId ? "已携带宠物" : "未读取到出战宠物"}；今日已挑战 ${attacks}/${maxAttacks} 次，已胜 ${wins}/${MAX_DAILY_CAMP_WINS} 次`, {
      stage: "prepare", formation, battleTeam: team, heroLevels, petEquipped: Boolean(teamSetParams.petUId), maxDailyAttacks: maxAttacks, maxDailyWins: MAX_DAILY_CAMP_WINS,
    });
    const forbidden = new Set(entry.forbiddenLineups);
    const lineupCache = state.lineupCache ||= new Map();
    const blockedTargets = state.blockedTargets ||= new Set();
    const targetConflicts = new Map();
    let dataRefreshRetries = 0;
    const refreshCampInfo = async () => {
      const refreshed = await client.sendWithPromise("club_getinfo", {}, 10000);
      fresh = refreshed?.body || refreshed;
      const daily = fresh?.siege?.attackMap?.[dayKey] || {};
      attacks = Math.max(attacks, Number(daily.attackCnt || 0));
      wins = Math.max(wins, Number(daily.aSuccessCnt || 0));
      entry.todayAttacks = attacks;
      entry.todayWins = wins;
      state.log("info", `营地状态已刷新：今日挑战 ${attacks}/${maxAttacks} 次，胜利 ${wins}/${MAX_DAILY_CAMP_WINS} 次`, { stage: "refresh", command: "club_getinfo" });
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
      // oppoMap 按星期保存多个对战日，自动挑战只能使用北京时间当天的对手。
      const opponentMap = fresh?.club?.oppoMap || {};
      const todayOpponent = opponentMap[String(matchDay)];
      const opponents = todayOpponent ? [todayOpponent] : [];
      if (!todayOpponent) {
        state.log("skipped", `未找到北京时间当天（星期 ${matchDay}）的营地对手，不查询其他对战日目标`, { stage: "select_day", matchDay, opponentDays: Object.keys(opponentMap) });
      }
      const targets = [];
      for (const opponent of opponents)
        for (const [nodeId, defender] of Object.entries(
          opponent?.defenders || {},
        )) {
          const cnt = Number(defender?.challengeCnt || 0);
          const allowed = row.camp_role_type === "main"
            ? cnt === 4
            : cnt >= 0 && cnt <= 3 && !(cnt === 3 && COMMANDER_NODES.has(Number(nodeId)));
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
      state.log("info", `目标筛选：符合难度 ${targets.length} 人，连续失败排除 ${targets.length - allowedTargets.length} 人，阵容排除 ${allowedTargets.length - attackTargets.length} 人，剩余 ${attackTargets.length} 人`, { stage: "select", eligibleTargets: targets.length, blockedTargets: targets.length - allowedTargets.length, lineupExcluded: allowedTargets.length - attackTargets.length, availableTargets: attackTargets.length });
      attackTargets.sort((a, b) =>
        (targetConflicts.get(String(a.roleId)) ?? 0) -
        (targetConflicts.get(String(b.roleId)) ?? 0) ||
        rankTarget(a, b),
      );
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
      const targetKey = String(target.roleId);
      const before = Number(target.challengeCnt || 0);
      const targetDetail = { targetRoleId: String(target.roleId), targetName: target.name || "", opponentName: target.opponentName, nodeId: target.nodeId, challengeCnt: before, failCnt: Number(target.failCnt || 0), difficulty: difficulty(before) };
      state.log("info", `准备挑战 ${target.opponentName || "对方俱乐部"} / ${target.name || target.roleId}（角色 ${target.roleId}，节点 ${target.nodeId}，${difficulty(before)}，被挑战 ${before} 次，失败计数 ${targetDetail.failCnt}），重新查询目标阵容`, { stage: "target", command: "club_gettargetteam", ...targetDetail });
      let result;
      try {
        // 与批量任务一致：每次攻击前重新查询当前目标，扫描缓存仅用于筛选。
        // 攻击准备不能回退到普通角色阵容查询，查询失败时不发送攻击。
        const targetTeam = await client.sendWithPromise("club_gettargetteam", { targetId: target.roleId }, 4000);
        target.lineupType = parseTargetLineup(targetTeam);
        lineupCache.set(String(target.roleId), Promise.resolve(target.lineupType));
        if (forbidden.size && (target.lineupType === "未知" || forbidden.has(target.lineupType))) {
          state.log("info", `目标 ${target.name || target.roleId} 最新阵容为 ${target.lineupType}，不符合禁止阵容规则，重新选人`, { stage: "select", ...targetDetail, lineupType: target.lineupType });
          continue;
        }
        state.log("info", `发起第 ${attacks + 1}/${maxAttacks} 次挑战：${target.name || target.roleId}，${difficulty(before)}，阵容 ${target.lineupType}（club_attack）`, { stage: "attack", command: "club_attack", ...targetDetail, lineupType: target.lineupType, formation });
        const attackStartedAt = Date.now();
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
        targetDetail.elapsedMs = Date.now() - attackStartedAt;
      } catch (error) {
        if (Number(error?.code) !== 13000070 && !String(error?.message || "").includes("[13000070]")) throw error;
        if (dataRefreshRetries >= cfg.maxDataRefreshRetries) {
          if (cfg.maxDataRefreshRetries === 0) throw error;
          throw Object.assign(new Error(`[13000070] 营地数据持续变化，刷新重试 ${cfg.maxDataRefreshRetries} 次后仍失败，停止当前玩家`), { campCommand: error.campCommand });
        }
        dataRefreshRetries += 1;
        const conflictCount = (targetConflicts.get(targetKey) ?? 0) + 1;
        targetConflicts.set(targetKey, conflictCount);
        const retryDelayMs = Math.max(cfg.attackDelayMs, 500) * dataRefreshRetries;
        state.log("warning", `营地数据已变化，刷新后重新选择目标，优先尝试冲突较少的候选（${dataRefreshRetries}/${cfg.maxDataRefreshRetries}）`, {
          stage: "retry", command: error.campCommand, ...targetDetail, retry: dataRefreshRetries, maxRetries: cfg.maxDataRefreshRetries, retryDelayMs, conflictCount,
        });
        await sleep(retryDelayMs);
        await refreshCampInfo();
        lineupCache.clear();
        continue;
      }
      dataRefreshRetries = 0;
      targetConflicts.delete(targetKey);
      const battle = result?.body || result;
      const win = battle?.battleData?.result?.accept?.ext?.curHP === 0;
      entry.attacks += 1;
      attacks += 1;
      if (win) wins += 1;
      entry.todayAttacks = attacks;
      entry.todayWins = wins;
      win ? (entry.wins += 1) : (entry.losses += 1);
      state.log(win ? "success" : "info", `挑战${win ? "胜利" : "失败"}：${target.name || target.roleId}（${difficulty(before)}，${target.lineupType}）；今日挑战 ${attacks}/${maxAttacks} 次，胜利 ${wins}/${MAX_DAILY_CAMP_WINS} 次，本轮 ${entry.wins} 胜 ${entry.losses} 负，耗时 ${targetDetail.elapsedMs}ms`, { stage: "battle", command: "club_attack", ...targetDetail, lineupType: target.lineupType, win, attacks: entry.attacks, wins: entry.wins, losses: entry.losses });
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
      state.log("info", `今日胜利已达上限 ${wins}/${MAX_DAILY_CAMP_WINS}，停止玩家挑战`, { stage: "limit" });
    } else if (attacks >= maxAttacks) {
      entry.skippedReason = "daily attack limit reached";
      state.log("info", `今日挑战已达上限 ${attacks}/${maxAttacks}，停止玩家挑战`, { stage: "limit" });
    }
    if (entry.deferred) return;
    if (cfg.attackPet && !state.petAttempted) {
      state.petAttempted = true;
      try {
        state.log("info", "开始挑战营地宠物（club_attackmonster）", { stage: "pet", command: "club_attackmonster" });
        const petResult = await client.sendWithPromise(
          "club_attackmonster",
          { useItem: false, teamSetParams },
          10000,
        );
        entry.pet = true;
        entry.petWin = (petResult?.body || petResult)?.battleData?.result?.accept?.ext?.curHP === 0;
        state.log("success", `宠物挑战完成：${entry.petWin ? "胜利" : "失败"}`, { stage: "pet", command: "club_attackmonster", win: entry.petWin });
      } catch (e) {
        entry.errors.push(`pet: ${e.message}`);
      }
    }
  }, state.log);
  state.elapsedMs = Date.now() - startedAt;
  if (entry.deferred) state.log("waiting", `本次暂缓，今日胜利 ${entry.todayWins}/${MAX_DAILY_CAMP_WINS} 次`, { stage: "member", elapsedMs: state.elapsedMs });
  return entry;
};

const finishMember = (state, status) => {
  const { entry, runType, log, elapsedMs } = state;
  if (runType === "camp_auto" && state.hasDailyStats && entry.todayWins < MAX_DAILY_CAMP_WINS) {
    const error = `自动挑战今日胜利不足 ${MAX_DAILY_CAMP_WINS} 次（${entry.todayWins}/${MAX_DAILY_CAMP_WINS}）`;
    entry.errors.push(error);
    log("partial", error, { stage: "win_check", maxDailyWins: MAX_DAILY_CAMP_WINS, skippedReason: entry.skippedReason });
  }
  const result = entry.errors.length ? "partial" : status;
  if (elapsedMs != null) {
    log(result === "success" ? "info" : result, `玩家执行结束：本轮挑战 ${entry.attacks} 次（${entry.wins} 胜 ${entry.losses} 负），今日挑战 ${entry.todayAttacks} 次、胜利 ${entry.todayWins} 次，异常 ${entry.errors.length} 项，耗时 ${elapsedMs}ms`, { stage: "member", attacks: entry.attacks, wins: entry.wins, losses: entry.losses, skippedReason: entry.skippedReason, elapsedMs });
  }
  writeMemberState(entry.roleId, result);
};

export const runClubCamp = async ({
  roleIds,
  runType = "camp",
  now = new Date(),
} = {}) => {
  const cfg = getClubCampConfig();
  const rows = getRows(roleIds);
  const runStartedAt = Date.now();
  const runId = String(createLog(runType, "info", `开始营地执行：${rows.length} 名成员，每日最多挑战 ${cfg.maxDailyAttacks} 次、胜利 ${MAX_DAILY_CAMP_WINS} 次，攻击间隔 ${cfg.attackDelayMs}ms，数据变化最多重试 ${cfg.maxDataRefreshRetries} 次`, { stage: "run", memberCount: rows.length, maxDailyAttacks: cfg.maxDailyAttacks, maxDailyWins: MAX_DAILY_CAMP_WINS, attackDelayMs: cfg.attackDelayMs, maxDataRefreshRetries: cfg.maxDataRefreshRetries, attackPet: cfg.attackPet }).lastInsertRowid);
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
        runType,
        log: (status, message, extra = {}) => createLog(runType, status, `${row.name}：${message}`, {
          roleId: key,
          runId,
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
            finishMember(state, "skipped");
            continue;
          }
          state.log("skipped", "暂无烈狱目标，队列仅剩母猪玩家，停止本轮排队");
          finishMember(state, "skipped");
          // 自动执行需逐人读取当天胜场，不能把尚未登录的成员按零胜结算。
          if (runType === "camp_auto") continue;
          for (const id of queue) {
            const member = readQueuedMember(id);
            if (!member || member.is_active !== 1 || member.camp_enabled === 0 || member.camp_role_type !== "main") continue;
            const pending = getState(member);
            pending.entry.deferred = false;
            pending.entry.skippedReason = "no hell target";
            pending.log("skipped", "暂无烈狱目标，队列仅剩母猪玩家，结束本轮挑战");
            finishMember(pending, "skipped");
          }
          queue.length = 0;
        }
      } else if (item.skippedReason !== "camp disabled") {
        finishMember(state, item.skippedReason === "no allowed lineup" ? "skipped" : "success");
      }
    } catch (e) {
      const loginFailed = e.code === "CAMP_BIN_LOGIN_FAILED";
      state.entry.deferred = false;
      state.entry.skippedReason = loginFailed ? "bin login failed" : "";
      state.entry.errors.push(e.message);
      state.log(loginFailed ? "skipped" : "failed", `执行终止${e.campCommand ? `（命令 ${e.campCommand}）` : ""}：${e.message}；本轮已挑战 ${state.entry.attacks} 次（${state.entry.wins} 胜 ${state.entry.losses} 负），继续处理后续成员`, { stage: "member", command: e.campCommand || null, error: e.message, attacks: state.entry.attacks, wins: state.entry.wins, losses: state.entry.losses });
      writeMemberState(current.role_id, loginFailed ? "skipped" : "failed");
    }
    await sleep(500);
  }
  const failedMembers = detail.filter((item) => item.errors.length);
  const failedMemberNames = failedMembers.map((item) => item.name || item.roleId);
  const failureDetails = failedMemberNames.length ? `（${failedMemberNames.join("、")}）` : "";
  const summary = {
    runId,
    elapsedMs: Date.now() - runStartedAt,
    totalMembers: rows.length,
    failedMembers: failedMembers.length,
    skippedMembers: detail.filter((item) => item.skippedReason === "bin login failed").length,
    noMatchMembers: detail.filter((item) => item.skippedReason === "no allowed lineup").length,
    waitingHellMembers: detail.filter((item) => item.skippedReason === "no hell target").length,
    attacks: detail.reduce((n, i) => n + (i.attacks || 0), 0),
    detail,
  };
  createLog(
    runType,
    failedMembers.length ? "partial" : "success",
    `营地执行完成：挑战 ${summary.attacks} 次，执行异常 ${summary.failedMembers} 人${failureDetails}，BIN 登录失败 ${summary.skippedMembers} 人，无允许阵容 ${summary.noMatchMembers} 人，无烈狱目标 ${summary.waitingHellMembers} 人，耗时 ${(summary.elapsedMs / 1000).toFixed(1)} 秒（批次 ${runId}）`,
    summary,
  );
  return summary;
};
export const getClubCampLogs = (limit = 50) =>
  campDb
    .prepare("SELECT * FROM club_camp_run_logs ORDER BY id DESC LIMIT ?")
    .all(Math.max(1, Math.min(1000, Number(limit) || 50)))
    .map((row) => ({
      id: row.id,
      runType: row.run_type,
      status: row.status,
      message: row.message,
      detail: parseJson(row.detail),
      createdAt: row.created_at,
    }));
export const getDueClubCampMembers = (now = new Date()) => {
  if (!isCampOpen(now)) return [];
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
