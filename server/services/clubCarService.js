import fs from "fs";
import path from "path";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import db from "../utils/db.js";
import { config } from "../config/index.js";
import { ensureDir, removeFileIfExists } from "../utils/fileSystem.js";
import {
  GameWebSocketClient,
  buildGameWsUrl,
  transformBinToToken,
} from "../utils/gameWebSocket.js";

const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;
const CLUB_MEMBER_TOKEN_SCOPE = "club_car_member_bind";
const CLUB_MEMBER_TOKEN_EXPIRES_IN = "2h";
const CLUB_MASTER_BIN_DIR = config.clubCarMasterBinDir;
const CLUB_MEMBER_BIN_DIR = config.clubCarMemberBinDir;
const CLUB_CAR_CONFIG_PACKAGE_TYPE = "club_car_config_package";
const CLUB_CAR_CONFIG_PACKAGE_VERSION = 1;
const SEND_MODE_VALUES = new Set(["orange", "red", "gold", "no_refresh"]);
const SEND_WINDOW_START_MINUTES = 6 * 60;
const SEND_WINDOW_END_MINUTES = 20 * 60;
const REVIVE_PILL_ITEM_ID = 1017;
const DEFAULT_SPUG_SMS_PUSH_URL = "https://push.spug.cc/send/p2eNa8D9qqm09gJQ";
const CAR_RESEARCH_PART_COSTS = [
  20, 21, 22, 23, 24, 26, 28, 30, 32, 34, 36, 38, 40, 42, 44, 47, 50, 53, 56,
  59, 62, 65, 68, 71, 74, 78, 82, 86, 90, 94, 99, 104, 109, 114, 119, 126, 133,
  140, 147, 154, 163, 172, 181, 190, 199, 210, 221, 232, 243, 369, 393, 422,
  457, 498, 548, 607, 678, 763, 865, 1011,
];

ensureDir(config.clubCarDataDir);
ensureDir(CLUB_MASTER_BIN_DIR);
ensureDir(CLUB_MEMBER_BIN_DIR);

const INVALID_FILENAME_CHARS = /[<>:"/\\|?*\x00-\x1F]/g;
const CJK_REGEX = /[\u4e00-\u9fff]/;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const decodeFilename = (name = "") => {
  const raw = String(name || "");
  if (!raw) return "";
  if (CJK_REGEX.test(raw)) return raw;
  try {
    const decoded = Buffer.from(raw, "latin1").toString("utf8");
    if (CJK_REGEX.test(decoded)) return decoded;
  } catch {
    // ignore
  }
  return raw;
};

const sanitizeFilename = (name = "") => {
  const safeName =
    path.basename(decodeFilename(name || "")).trim() || "role.bin";
  return safeName.replace(INVALID_FILENAME_CHARS, "_");
};

const normalizePathForCompare = (targetPath = "") => {
  const raw = String(targetPath || "").trim();
  if (!raw) return "";
  return path
    .resolve(raw)
    .replace(/[\\/]+/g, path.sep)
    .toLowerCase();
};

const isPathInsideDir = (targetPath, dirPath) => {
  const normalizedTarget = normalizePathForCompare(targetPath);
  const normalizedDir = normalizePathForCompare(dirPath);
  if (!normalizedTarget || !normalizedDir) return false;
  return (
    normalizedTarget === normalizedDir ||
    normalizedTarget.startsWith(`${normalizedDir}${path.sep}`)
  );
};

const isClubCarManagedMemberBinPath = (targetPath) =>
  isPathInsideDir(targetPath, CLUB_MEMBER_BIN_DIR);

const resolveExistingClubCarBinPath = (targetPath = "") => {
  const rawPath = String(targetPath || "").trim();
  if (!rawPath) return "";
  if (fs.existsSync(rawPath)) return rawPath;

  const filename = path.basename(rawPath);
  if (!filename) return "";

  const candidates = [
    path.join(CLUB_MEMBER_BIN_DIR, filename),
    path.join(CLUB_MASTER_BIN_DIR, filename),
  ];

  return candidates.find((candidate) => fs.existsSync(candidate)) || "";
};

const updateMemberBinPathIfMoved = (row, resolvedPath) => {
  if (!row?.id || !resolvedPath) return;
  if (
    normalizePathForCompare(row.bound_bin_path) ===
    normalizePathForCompare(resolvedPath)
  )
    return;
  db.prepare(
    `
    UPDATE club_car_members
    SET bound_bin_path = ?, updated_at = ?
    WHERE id = ?
  `,
  ).run(resolvedPath, new Date().toISOString(), row.id);
};

const persistManagedMemberBin = ({
  roleId,
  sourcePath,
  fileName = "",
  moveSource = false,
}) => {
  const normalizedRoleId = String(roleId || "").trim();
  if (!normalizedRoleId) {
    const err = new Error("roleId is required");
    err.status = 400;
    throw err;
  }

  const normalizedSourcePath = String(sourcePath || "").trim();
  if (!normalizedSourcePath) {
    const err = new Error("file path is required");
    err.status = 400;
    throw err;
  }
  if (!fs.existsSync(normalizedSourcePath)) {
    const err = new Error("source bin file not found");
    err.status = 404;
    throw err;
  }

  const row = getMemberRowByRoleId(normalizedRoleId);
  if (!row) return null;

  const now = new Date().toISOString();
  const safeName = sanitizeFilename(
    fileName || path.basename(normalizedSourcePath),
  );
  const storedName = `member_${normalizedRoleId}_${Date.now()}_${safeName}`;
  const destination = path.join(CLUB_MEMBER_BIN_DIR, storedName);

  try {
    if (moveSource) {
      fs.renameSync(normalizedSourcePath, destination);
    } else {
      fs.copyFileSync(normalizedSourcePath, destination);
    }
  } catch (error) {
    removeFileIfExists(destination);
    throw error;
  }

  try {
    if (
      row.bound_bin_path &&
      normalizePathForCompare(row.bound_bin_path) !==
        normalizePathForCompare(destination) &&
      isClubCarManagedMemberBinPath(row.bound_bin_path)
    ) {
      removeFileIfExists(row.bound_bin_path);
    }

    db.prepare(
      `
      UPDATE club_car_members
      SET bound_bin_path = ?, bound_bin_name = ?, bound_at = ?, updated_at = ?
      WHERE role_id = ?
    `,
    ).run(destination, safeName, now, now, normalizedRoleId);

    return mapMember(getMemberRowByRoleId(normalizedRoleId));
  } catch (error) {
    removeFileIfExists(destination);
    throw error;
  }
};

const clearClubMemberBindingRow = (row) => {
  if (!row) return null;
  if (row.bound_bin_path && isClubCarManagedMemberBinPath(row.bound_bin_path)) {
    removeFileIfExists(row.bound_bin_path);
  }
  db.prepare(
    `
    UPDATE club_car_members
    SET bound_bin_path = NULL, bound_bin_name = NULL, bound_at = NULL, updated_at = ?
    WHERE id = ?
  `,
  ).run(new Date().toISOString(), row.id);
  return mapMember(getMemberRowById(row.id));
};

const normalizeTimeHHmm = (value, fallback = "12:00") => {
  const text = String(value || "").trim();
  const match = text.match(/^(\d{1,2}):(\d{1,2})$/);
  if (!match) return fallback;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return fallback;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
};

const toMinutesOfDay = (hhmm) => {
  const [hourText = "0", minuteText = "0"] = String(hhmm || "00:00").split(":");
  const hour = Number(hourText);
  const minute = Number(minuteText);
  return hour * 60 + minute;
};

const getForwardGapMinutes = (startHHmm, endHHmm) => {
  const start = toMinutesOfDay(startHHmm);
  const end = toMinutesOfDay(endHHmm);
  return (end - start + 24 * 60) % (24 * 60);
};

const ensureSendClaimGap = (sendHHmm, claimHHmm) => {
  const gap = getForwardGapMinutes(sendHHmm, claimHHmm);
  if (gap < 240) {
    const err = new Error(
      "claim time must be at least 4 hours after send time",
    );
    err.status = 400;
    throw err;
  }
};

const formatHHmm = (date = new Date()) =>
  `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;

const parseDateSafe = (value) => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date;
};

const isSameLocalDate = (dateA, dateB) =>
  dateA.getFullYear() === dateB.getFullYear() &&
  dateA.getMonth() === dateB.getMonth() &&
  dateA.getDate() === dateB.getDate();

const isSameDayByIso = (isoText, now = new Date()) => {
  const date = parseDateSafe(isoText);
  if (!date) return false;
  return isSameLocalDate(date, now);
};

const hasPlanSucceededToday = (planRow, now = new Date()) => {
  const lastRunAt = parseDateSafe(planRow?.last_run_at);
  if (!lastRunAt) return false;
  return isSameLocalDate(lastRunAt, now);
};

const isMondayToWednesdayWindow = (now = new Date()) => {
  const weekday = now.getDay(); // 0..6, Monday=1
  const minutes = now.getHours() * 60 + now.getMinutes();
  return (
    weekday >= 1 &&
    weekday <= 3 &&
    minutes >= SEND_WINDOW_START_MINUTES &&
    minutes <= SEND_WINDOW_END_MINUTES
  );
};

const isMondayToWednesday = (now = new Date()) => {
  const weekday = now.getDay(); // 0..6, Monday=1
  return weekday >= 1 && weekday <= 3;
};

const mapConfig = (row) => {
  if (!row) return null;
  return {
    masterBinPath: row.master_bin_path || "",
    masterBinName: decodeFilename(row.master_bin_name || ""),
    sendCron: row.send_cron || "0 12 * * *",
    claimCron: row.claim_cron || "0 16 * * *",
    enabled: row.enabled === 1,
    minColor: Number(row.min_color ?? 4),
    maxRefreshTimes: Number(row.max_refresh_times ?? 20),
    smsPushUrl: normalizePushUrl(row.sms_push_url || DEFAULT_SPUG_SMS_PUSH_URL),
    smsMasterPhone: normalizePhone(row.sms_master_phone || ""),
    updatedAt: row.updated_at,
  };
};

const mapMember = (row) => {
  if (!row) return null;
  return {
    id: row.id,
    roleId: String(row.role_id),
    name: row.name,
    avatar: row.avatar || "",
    power: Number(row.power || 0),
    position: Number(row.position || 0),
    targetRoleId: row.target_role_id ? String(row.target_role_id) : "",
    sendTime: normalizeTimeHHmm(row.send_time, "12:00"),
    claimTime: normalizeTimeHHmm(row.claim_time, "16:00"),
    claimEnabled: row.claim_enabled === 1,
    phone: normalizePhone(row.phone || ""),
    lastSendAt: row.last_send_at || "",
    lastHelpAt: row.last_help_at || "",
    lastClaimAt: row.last_claim_at || "",
    boundBinPath: row.bound_bin_path || "",
    boundBinName: decodeFilename(row.bound_bin_name || ""),
    boundAt: row.bound_at || "",
    isActive: row.is_active === 1,
    hasPassword: !!row.password_hash,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const mapClubInfo = (row) => {
  if (!row) return null;
  return {
    clubId: row.club_id || "",
    clubName: row.club_name || "",
    clubAvatar: row.club_avatar || "",
    leaderRoleId: row.leader_role_id || "",
    leaderName: row.leader_name || "",
    updatedAt: row.updated_at || "",
  };
};

const mapRunLog = (row) => {
  if (!row) return null;
  return {
    id: row.id,
    runType: row.run_type,
    status: row.status,
    message: row.message,
    detail: row.detail ? JSON.parse(row.detail) : null,
    createdAt: row.created_at,
  };
};

const mapRevivePillDailyStat = (row) => {
  if (!row) return null;
  return {
    id: row.id,
    statDate: row.stat_date,
    roleId: String(row.role_id),
    name: row.name || String(row.role_id),
    revivePillCount: Number(row.revive_pill_count || 0),
    sampledAt: row.sampled_at || "",
    runType: row.run_type || "",
    planId: row.plan_id ? Number(row.plan_id) : null,
    createdAt: row.created_at || "",
    updatedAt: row.updated_at || "",
  };
};

const mapPlan = (row) => {
  if (!row) return null;
  const sender = getMemberRowByRoleId(row.sender_role_id);
  const target = getMemberRowByRoleId(row.target_role_id);
  const latestLog = getLatestPlanRunLog(row.id);
  const latestDetail = latestLog?.detail
    ? parseJsonSafe(latestLog.detail, null)
    : parseJsonSafe(row.last_result_detail, null);
  return {
    id: row.id,
    weekday: Number(row.weekday || 1),
    targetRoleId: String(row.target_role_id),
    senderRoleId: String(row.sender_role_id),
    sendMode: row.send_mode || "red",
    sendTime: normalizeTimeHHmm(row.send_time, "06:00"),
    isActive: row.is_active === 1,
    lastRunAt: row.last_run_at || "",
    lastAttemptAt: latestLog?.created_at || row.last_attempt_at || "",
    lastResultStatus: latestLog?.status || row.last_result_status || "",
    lastResultDetail: latestDetail,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    sender: sender ? mapMember(sender) : null,
    target: target ? mapMember(target) : null,
  };
};

const getConfigRow = () =>
  db.prepare("SELECT * FROM club_car_config WHERE id = 1").get();
const getClubInfoRow = () =>
  db.prepare("SELECT * FROM club_car_club_info WHERE id = 1").get();
const getMemberRowById = (id) =>
  db.prepare("SELECT * FROM club_car_members WHERE id = ?").get(id);
const getMemberRowByRoleId = (roleId) =>
  db
    .prepare("SELECT * FROM club_car_members WHERE role_id = ?")
    .get(String(roleId));
const getPlanRowById = (id) =>
  db.prepare("SELECT * FROM club_car_send_plans WHERE id = ?").get(id);
const getLatestPlanRunLog = (planId) =>
  db
    .prepare(
      `
  SELECT * FROM club_car_plan_run_logs
  WHERE plan_id = ?
  ORDER BY created_at DESC, id DESC
  LIMIT 1
`,
    )
    .get(planId);
const getPlanRowsBySenderRoleId = (roleId) =>
  db
    .prepare(
      `
  SELECT * FROM club_car_send_plans
  WHERE sender_role_id = ? AND is_active = 1
  ORDER BY weekday ASC, send_time ASC, id ASC
`,
    )
    .all(String(roleId));

const parseJsonSafe = (value, fallback = null) => {
  try {
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
};

const getPlanRefreshAttemptsForDate = (planId, now = new Date()) => {
  const rows = db
    .prepare(
      `
    SELECT detail, created_at FROM club_car_plan_run_logs
    WHERE plan_id = ?
    ORDER BY created_at ASC, id ASC
  `,
    )
    .all(planId);

  return rows.reduce((total, row) => {
    const createdAt = parseDateSafe(row.created_at);
    if (!createdAt || !isSameLocalDate(createdAt, now)) return total;

    const detail = parseJsonSafe(row.detail, null);
    const attempts = Number(
      detail?.runRefreshAttempts ??
        detail?.currentRefreshAttempts ??
        detail?.refreshAttempts ??
        0,
    );
    return total + (Number.isFinite(attempts) ? attempts : 0);
  }, 0);
};

const hasPlanWechatNotifiedForDate = (planId, now = new Date()) => {
  const rows = db
    .prepare(
      `
    SELECT detail, created_at FROM club_car_plan_run_logs
    WHERE plan_id = ?
    ORDER BY created_at DESC, id DESC
  `,
    )
    .all(planId);

  return rows.some((row) => {
    const createdAt = parseDateSafe(row.created_at);
    if (!createdAt || !isSameLocalDate(createdAt, now)) return false;
    const detail = parseJsonSafe(row.detail, null);
    return detail?.wechatNotified === true;
  });
};

const pickFirst = (...values) => {
  for (const value of values) {
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      return String(value);
    }
  }
  return "";
};

const normalizeWeekday = (value, fallback = 1) => {
  const weekday = Number(value);
  if (!Number.isInteger(weekday) || weekday < 1 || weekday > 3) return fallback;
  return weekday;
};

const normalizeSendMode = (value, fallback = "red") => {
  const mode = String(value || "")
    .trim()
    .toLowerCase();
  return SEND_MODE_VALUES.has(mode) ? mode : fallback;
};

const normalizeSendTime = (value, fallback = "06:00") => {
  const time = normalizeTimeHHmm(value, fallback);
  const minutes = toMinutesOfDay(time);
  if (
    minutes < SEND_WINDOW_START_MINUTES ||
    minutes > SEND_WINDOW_END_MINUTES
  ) {
    const err = new Error("send time must be between 06:00 and 20:00");
    err.status = 400;
    throw err;
  }
  return time;
};

const normalizePhone = (value = "") =>
  String(value || "")
    .trim()
    .replace(/[^\d+,]/g, "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .join(",");

const normalizePushUrl = (value = "", fallback = DEFAULT_SPUG_SMS_PUSH_URL) => {
  const text = String(value || "").trim();
  if (!text) return fallback;
  try {
    const url = new URL(text);
    if (!["http:", "https:"].includes(url.protocol)) return fallback;
    return url.toString();
  } catch {
    return fallback;
  }
};

const getLocalWeekday = (date = new Date()) => {
  const weekday = date.getDay();
  return weekday >= 1 && weekday <= 3 ? weekday : 0;
};

const normalizeMemberSnapshot = (member, index) => ({
  roleId: String(member?.roleId || member?.role_id || member?.id || ""),
  name: String(
    member?.name ||
      member?.nickname ||
      member?.roleName ||
      `member_${index + 1}`,
  ),
  avatar: pickFirst(
    member?.avatar,
    member?.headImg,
    member?.head,
    member?.icon,
    member?.photo,
    member?.pic,
  ),
  power: Number(member?.power || member?.fightValue || 0),
  position: Number(member?.position || member?.duty || 0),
});

const buildSnapshotFromLegionResp = (legionResp) => {
  const info = legionResp?.body?.info || legionResp?.info || {};
  const membersMap = info?.members || {};
  const members = Object.values(membersMap || {})
    .map((member, index) => normalizeMemberSnapshot(member, index))
    .filter((member) => member.roleId);

  const leaderRoleId = pickFirst(
    info?.leaderRoleId,
    info?.ownerRoleId,
    info?.leaderId,
    info?.ownerId,
  );
  const leaderMember =
    members.find((item) => item.roleId === leaderRoleId) || null;

  return {
    clubId: pickFirst(info?.id, info?.legionId, info?.clubId),
    clubName: pickFirst(info?.name, info?.legionName, info?.clubName),
    clubAvatar: pickFirst(
      info?.logo,
      info?.avatar,
      info?.head,
      info?.icon,
      info?.badge,
    ),
    leaderRoleId,
    leaderName:
      leaderMember?.name || pickFirst(info?.leaderName, info?.ownerName),
    members,
    raw: info || {},
  };
};

const backfillClubSnapshotAssetsIfNeeded = () => {
  const clubRow = getClubInfoRow();
  if (!clubRow?.raw_snapshot) return;

  const raw = parseJsonSafe(clubRow.raw_snapshot, {});
  const rawMembers =
    raw?.members && typeof raw.members === "object"
      ? Object.values(raw.members)
      : [];

  if (!rawMembers.length) return;

  const now = new Date().toISOString();
  const updateMemberAvatar = db.prepare(`
    UPDATE club_car_members
    SET avatar = ?, updated_at = ?
    WHERE role_id = ?
      AND is_active = 1
      AND (avatar IS NULL OR avatar = '')
  `);

  const tx = db.transaction(() => {
    for (const member of rawMembers) {
      const roleId = String(
        member?.roleId || member?.role_id || member?.id || "",
      );
      const avatar = pickFirst(
        member?.avatar,
        member?.headImg,
        member?.head,
        member?.icon,
        member?.photo,
        member?.pic,
      );
      if (!roleId || !avatar) continue;
      updateMemberAvatar.run(avatar, now, roleId);
    }

    const clubAvatar = pickFirst(
      raw?.logo,
      raw?.avatar,
      raw?.head,
      raw?.icon,
      raw?.badge,
    );
    if (
      clubAvatar &&
      (!clubRow.club_avatar || String(clubRow.club_avatar).trim() === "")
    ) {
      db.prepare(
        `
        UPDATE club_car_club_info
        SET club_avatar = ?, updated_at = ?
        WHERE id = 1
      `,
      ).run(clubAvatar, now);
    }
  });

  tx();
};

const persistClubSnapshot = (snapshot) => {
  const now = new Date().toISOString();
  const tx = db.transaction((payload) => {
    db.prepare(
      `
      UPDATE club_car_club_info
      SET club_id = ?, club_name = ?, club_avatar = ?, leader_role_id = ?, leader_name = ?, raw_snapshot = ?, updated_at = ?
      WHERE id = 1
    `,
    ).run(
      payload.clubId || "",
      payload.clubName || "",
      payload.clubAvatar || "",
      payload.leaderRoleId || "",
      payload.leaderName || "",
      JSON.stringify(payload.raw || {}),
      now,
    );

    db.prepare("UPDATE club_car_members SET is_active = 0, updated_at = ?").run(
      now,
    );

    const upsert = db.prepare(`
      INSERT INTO club_car_members (
        role_id, name, avatar, power, position, is_active, send_time, claim_time, claim_enabled, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, 1, '12:00', '16:00', 0, ?, ?)
      ON CONFLICT(role_id) DO UPDATE SET
        name = excluded.name,
        avatar = excluded.avatar,
        power = excluded.power,
        position = excluded.position,
        is_active = 1,
        updated_at = excluded.updated_at
    `);

    for (const member of payload.members || []) {
      upsert.run(
        member.roleId,
        member.name,
        member.avatar || "",
        member.power,
        member.position,
        now,
        now,
      );
    }
  });
  tx(snapshot);
  return now;
};

const refreshClubSnapshotFromBin = async (masterBinPath) => {
  const snapshot = await withWsClientFromBin(masterBinPath, async (client) => {
    const legionResp = await client.sendWithPromise(
      "legion_getinfo",
      {},
      10000,
    );
    return buildSnapshotFromLegionResp(legionResp);
  });
  persistClubSnapshot(snapshot);
  return snapshot;
};

const createRunLog = (runType, status, message, detail = null) => {
  db.prepare(
    `
    INSERT INTO club_car_run_logs (run_type, status, message, detail, created_at)
    VALUES (?, ?, ?, ?, ?)
  `,
  ).run(
    runType,
    status,
    message,
    detail ? JSON.stringify(detail) : null,
    new Date().toISOString(),
  );
};

const normalizeCars = (raw) => {
  const payload = raw || {};
  const body = payload.body || payload;
  const roleCar = body.roleCar || body.rolecar || {};
  const carMap = roleCar.carDataMap || roleCar.cardatamap;

  if (carMap && typeof carMap === "object") {
    return Object.entries(carMap).map(([id, info], index) => ({
      key: index,
      id: String(id),
      ...(info || {}),
    }));
  }

  let list =
    body.cars || body.list || body.data || body.carList || body.vehicles || [];
  if (!Array.isArray(list) && list && typeof list === "object") {
    list = Object.values(list);
  }
  if (Array.isArray(body) && list.length === 0) {
    list = body;
  }

  return (Array.isArray(list) ? list : []).map((item, index) => ({
    key: index,
    id: String(item?.id ?? index),
    ...(item || {}),
  }));
};

const BIG_PRIZE_RULES = [
  { type: 2, itemId: 0, minValue: 2000 },
  { type: 3, itemId: 1001, minValue: 10 },
  { type: 3, itemId: 1022, minValue: 2000 },
  { type: 3, itemId: 1023, minValue: 5 },
  { type: 3, itemId: 3201, minValue: 10 },
];

const GOLD_MODE_BIG_PRIZE_RULES = [
  { type: 2, itemId: 0, minValue: 2000 },
  { type: 3, itemId: 1022, minValue: 2000 },
  { type: 3, itemId: 1023, minValue: 5 },
];

const normalizeRewardValue = (reward) =>
  Number(
    reward?.value || reward?.num || reward?.quantity || reward?.count || 0,
  );

const getRewardKey = (reward) =>
  `${Number(reward?.type || 0)}:${Number(reward?.itemId || 0)}`;

const CLUB_CAR_ITEM_NAME_MAP = {
  1001: "招募令",
  1022: "白玉",
  1023: "彩玉",
  3201: "红色万能碎片",
  35002: "刷新券",
};

const rewardMatchesRule = (reward, rule) =>
  getRewardKey(reward) === `${rule.type}:${rule.itemId}` &&
  normalizeRewardValue(reward) >= rule.minValue;

const isHighValueReward = (reward) =>
  BIG_PRIZE_RULES.some((rule) => rewardMatchesRule(reward, rule));

const formatRewardLabel = (reward) => {
  const type = Number(reward?.type || 0);
  const itemId = Number(reward?.itemId || 0);
  const value = normalizeRewardValue(reward);

  if (type === 2) return `金砖 ${value}`;
  if (type === 3)
    return `${CLUB_CAR_ITEM_NAME_MAP[itemId] || `物品${itemId}`} ${value}`;
  if (type === 1) return `金币 ${value}`;
  return `类型${type} 物品${itemId} ${value}`;
};

const findMatchedRewards = (rewards, rules) => {
  if (!Array.isArray(rewards)) return [];
  return rewards
    .filter((reward) => rules.some((rule) => rewardMatchesRule(reward, rule)))
    .map(formatRewardLabel);
};

const hasGoldModeBigReward = (rewards) => {
  if (!Array.isArray(rewards)) return false;
  return rewards.some((reward) =>
    GOLD_MODE_BIG_PRIZE_RULES.some((rule) => rewardMatchesRule(reward, rule)),
  );
};

const isBigPrize = (rewards) => {
  if (!Array.isArray(rewards)) return false;
  return countBigPrizes(rewards) > 0;
};

const countBigPrizes = (rewards) => {
  if (!Array.isArray(rewards)) return 0;
  return rewards.filter((reward) => isHighValueReward(reward)).length;
};

const countRacingRefreshTickets = (rewards) => {
  if (!Array.isArray(rewards)) return 0;
  return rewards.reduce((acc, reward) => {
    if (
      Number(reward?.type || 0) === 3 &&
      Number(reward?.itemId || 0) === 35002
    ) {
      return acc + Number(reward?.value || 0);
    }
    return acc;
  }, 0);
};

// Match frontend smart-send quality logic.
const shouldSendCarByQuality = (car, tickets, minColor = 4) => {
  const color = Number(car?.color || 0);
  const rewards = Array.isArray(car?.rewards) ? car.rewards : [];
  const bigPrizeCount = countBigPrizes(rewards);
  const isOrangeCar = color === 4 && Number(minColor || 4) <= 4;

  if (tickets >= 6) {
    return (
      color >= minColor &&
      (color >= 5 || (isOrangeCar ? bigPrizeCount >= 2 : bigPrizeCount >= 1))
    );
  }
  if (color >= Math.max(Number(minColor || 4), 6)) return true;
  if (color === 5) return bigPrizeCount >= 1;
  if (isOrangeCar) return bigPrizeCount >= 2;
  return color >= minColor || bigPrizeCount >= 1;
};

const canClaimCar = (car) => {
  const sendAt = Number(car?.sendAt || 0);
  if (!sendAt) return false;
  const sendAtMs = sendAt < 1e12 ? sendAt * 1000 : sendAt;
  return Date.now() - sendAtMs >= FOUR_HOURS_MS;
};

const meetsNoRefreshSendMode = (car, minColor = 4) => {
  const color = Number(car?.color || 0);
  return color >= Math.max(Number(minColor || 4), 5);
};

const readRefreshTicketCount = (roleInfoResp) =>
  Number(roleInfoResp?.role?.items?.[35002]?.quantity || 0);

const readCarPartCount = (roleInfoResp) =>
  Number(roleInfoResp?.role?.items?.[35009]?.quantity || 0);

const readItemCount = (roleInfoResp, itemId) => {
  const items = roleInfoResp?.role?.items;
  if (!items) return 0;

  const direct = items[itemId] ?? items[String(itemId)];
  if (direct !== undefined && direct !== null) {
    if (typeof direct === "number") return Number(direct || 0);
    return Number(direct.quantity ?? direct.count ?? direct.num ?? 0);
  }

  if (Array.isArray(items)) {
    const matched = items.find(
      (item) => Number(item?.itemId ?? item?.id) === Number(itemId),
    );
    return Number(matched?.quantity ?? matched?.count ?? matched?.num ?? 0);
  }

  return 0;
};

const readRevivePillCount = (roleInfoResp) =>
  readItemCount(roleInfoResp, REVIVE_PILL_ITEM_ID);

const formatLocalDate = (date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const recordRevivePillDailyStat = ({
  roleId,
  name,
  count,
  sampledAt,
  runType = "",
  planId = null,
}) => {
  const normalizedRoleId = String(roleId || "").trim();
  if (!normalizedRoleId) return null;

  const sampledDate = parseDateSafe(sampledAt) || new Date();
  const sampledAtText = sampledDate.toISOString();
  const statDate = formatLocalDate(sampledDate);
  const nowIso = new Date().toISOString();

  db.prepare(
    `
    INSERT INTO club_car_revive_pill_daily_stats (
      stat_date, role_id, name, revive_pill_count, sampled_at, run_type, plan_id, created_at, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(stat_date, role_id) DO UPDATE SET
      name = excluded.name,
      revive_pill_count = excluded.revive_pill_count,
      sampled_at = excluded.sampled_at,
      run_type = excluded.run_type,
      plan_id = excluded.plan_id,
      updated_at = excluded.updated_at
  `,
  ).run(
    statDate,
    normalizedRoleId,
    String(name || normalizedRoleId),
    Number(count || 0),
    sampledAtText,
    runType || null,
    planId ? Number(planId) : null,
    nowIso,
    nowIso,
  );

  return {
    statDate,
    roleId: normalizedRoleId,
    name: String(name || normalizedRoleId),
    revivePillCount: Number(count || 0),
    sampledAt: sampledAtText,
  };
};

const sampleRevivePillDailyStatFromRoleInfo = ({
  roleInfoResp,
  roleId,
  name,
  sampledAt,
  runType,
  planId = null,
}) => {
  const revivePillCount = readRevivePillCount(roleInfoResp);
  const stat = recordRevivePillDailyStat({
    roleId,
    name,
    count: revivePillCount,
    sampledAt,
    runType,
    planId,
  });

  return {
    revivePillCount,
    sampledAt: stat?.sampledAt || sampledAt,
  };
};

// 营地自动任务复用赛车系统的复活丹统计写入逻辑。
export const recordClubCarRevivePillSample = ({
  roleInfoResp,
  roleId,
  name,
  sampledAt = new Date(),
  runType = "camp",
}) =>
  sampleRevivePillDailyStatFromRoleInfo({
    roleInfoResp,
    roleId,
    name,
    sampledAt: sampledAt instanceof Date ? sampledAt.toISOString() : sampledAt,
    runType,
  });

const readCarResearchLevel = (carResp) =>
  Number(
    carResp?.body?.roleCar?.research?.[1] ||
      carResp?.roleCar?.research?.[1] ||
      0,
  );

const tryUpgradeCarResearch = async (client, memberEntry, initialLevel = 0) => {
  let level = Number(initialLevel || 0);
  let upgraded = 0;

  while (level < CAR_RESEARCH_PART_COSTS.length) {
    let roleInfoResp;
    try {
      roleInfoResp = await client.sendWithPromise("role_getroleinfo", {}, 5000);
    } catch (error) {
      memberEntry.errors.push(
        `read research parts failed: ${error?.message || error}`,
      );
      break;
    }

    const parts = readCarPartCount(roleInfoResp);
    const required = CAR_RESEARCH_PART_COSTS[level];
    if (parts < required) break;

    try {
      await client.sendWithPromise("car_research", { researchId: 1 }, 5000);
      upgraded += 1;
      level += 1;
      await sleep(300);
    } catch (error) {
      memberEntry.errors.push(
        `car research failed at level ${level + 1}: ${error?.message || error}`,
      );
      break;
    }
  }

  return { upgraded, level };
};

const tryClaimCarResearchReward = async (client, memberEntry) => {
  try {
    const rewardResp = await client.sendWithPromise(
      "car_claimpartconsumereward",
      {},
      5000,
    );
    return !!rewardResp?.reward;
  } catch {
    return false;
  }
};

const prepareCarsBeforeSend = async (client, planEntry, nowIso) => {
  let claimed = 0;
  let researchLevel = 0;
  let researchUpgraded = 0;
  let researchRewardClaimed = false;

  try {
    const carResp = await client.sendWithPromise("car_getrolecar", {}, 10000);
    researchLevel = readCarResearchLevel(carResp);
    const cars = normalizeCars(carResp?.body ?? carResp);

    for (const car of cars) {
      if (!canClaimCar(car)) continue;
      try {
        await client.sendWithPromise(
          "car_claim",
          { carId: String(car.id) },
          10000,
        );
        claimed += 1;
      } catch (error) {
        planEntry.errors.push(
          `pre-send claim car ${car.id}: ${error?.message || error}`,
        );
      }
      await sleep(300);
    }

    if (claimed > 0) {
      const researchResult = await tryUpgradeCarResearch(
        client,
        planEntry,
        researchLevel,
      );
      researchUpgraded = researchResult.upgraded;
      researchLevel = researchResult.level;
      if (researchUpgraded > 0) {
        researchRewardClaimed = await tryClaimCarResearchReward(
          client,
          planEntry,
        );
      }
      updateMemberClaimAt(planEntry.senderRoleId, nowIso);
    }
  } catch (error) {
    planEntry.errors.push(
      `pre-send prepare failed: ${error?.message || error}`,
    );
  }

  return {
    claimed,
    researchLevel,
    researchUpgraded,
    researchRewardClaimed,
  };
};

const withWsClientFromBin = async (binPath, fn) => {
  const resolvedBinPath = resolveExistingClubCarBinPath(binPath);
  if (!resolvedBinPath) {
    const err = new Error("member bin file not found, please rebind BIN");
    err.status = 404;
    throw err;
  }
  const tokenStr = await transformBinToToken(resolvedBinPath);
  const wsUrl = buildGameWsUrl(tokenStr);
  const wsClient = new GameWebSocketClient(wsUrl, { autoReconnect: false });
  await wsClient.connect();
  try {
    return await fn(wsClient);
  } finally {
    wsClient.disconnect();
  }
};

const checkSendPermission = (memberRow, now = new Date()) => {
  if (!isMondayToWednesdayWindow(now)) {
    return {
      ok: false,
      reason: "send time window is Monday-Wednesday 06:00-20:00",
    };
  }
  return { ok: true };
};

const updateMemberSendAt = (roleId, isoText) => {
  db.prepare(
    "UPDATE club_car_members SET last_send_at = ?, updated_at = ? WHERE role_id = ?",
  ).run(isoText, isoText, String(roleId));
};

const updateMemberHelpAt = (roleId, isoText) => {
  db.prepare(
    "UPDATE club_car_members SET last_help_at = ?, updated_at = ? WHERE role_id = ?",
  ).run(isoText, isoText, String(roleId));
};

const updateMemberClaimAt = (roleId, isoText) => {
  db.prepare(
    "UPDATE club_car_members SET last_claim_at = ?, updated_at = ? WHERE role_id = ?",
  ).run(isoText, isoText, String(roleId));
};

const updateCarFromResponse = (car, responseData) => {
  if (!responseData || typeof responseData !== "object") return car;
  if (responseData.color !== undefined) car.color = Number(responseData.color);
  if (responseData.refreshCount !== undefined)
    car.refreshCount = Number(responseData.refreshCount);
  if (responseData.rewards !== undefined) car.rewards = responseData.rewards;
  return car;
};

const getActiveBoundMemberRows = (roleIds = null) => {
  const rows = db
    .prepare(
      `
    SELECT * FROM club_car_members
    WHERE is_active = 1
      AND bound_bin_path IS NOT NULL
      AND bound_bin_path != ''
    ORDER BY power DESC, id ASC
  `,
    )
    .all();
  if (!Array.isArray(roleIds) || roleIds.length === 0) return rows;
  const set = new Set(roleIds.map((item) => String(item)));
  return rows.filter((row) => set.has(String(row.role_id)));
};

const assertPlanConflict = ({
  weekday,
  senderRoleId,
  sendTime,
  excludeId = null,
}) => {
  const row = excludeId
    ? db
        .prepare(
          `
      SELECT id FROM club_car_send_plans
      WHERE is_active = 1
        AND weekday = ?
        AND sender_role_id = ?
        AND send_time = ?
        AND id != ?
    `,
        )
        .get(weekday, String(senderRoleId), sendTime, excludeId)
    : db
        .prepare(
          `
      SELECT id FROM club_car_send_plans
      WHERE is_active = 1
        AND weekday = ?
        AND sender_role_id = ?
        AND send_time = ?
    `,
        )
        .get(weekday, String(senderRoleId), sendTime);

  if (row) {
    const err = new Error(
      "the sender already has a rule at the same weekday and time slot",
    );
    err.status = 400;
    throw err;
  }
};

const assertPlanGapConflict = ({
  weekday,
  senderRoleId,
  targetRoleId,
  sendTime,
  excludeId = null,
}) => {
  const rows = db
    .prepare(
      `
    SELECT id, sender_role_id, target_role_id, send_time
    FROM club_car_send_plans
    WHERE is_active = 1
      AND weekday = ?
    ORDER BY send_time ASC, id ASC
  `,
    )
    .all(weekday);

  const currentMinutes = toMinutesOfDay(sendTime);

  for (const row of rows) {
    if (excludeId && Number(row.id) === Number(excludeId)) continue;
    const existingMinutes = toMinutesOfDay(
      normalizeTimeHHmm(row.send_time, "06:00"),
    );
    const gap = Math.abs(existingMinutes - currentMinutes);
    if (gap >= 240) continue;

    if (String(row.target_role_id) === String(targetRoleId)) {
      const err = new Error(
        "the same target member must be spaced at least 4 hours apart on the same weekday",
      );
      err.status = 400;
      throw err;
    }

    if (String(row.sender_role_id) === String(senderRoleId)) {
      const err = new Error(
        "the same sender must be spaced at least 4 hours apart on the same weekday",
      );
      err.status = 400;
      throw err;
    }
  }
};

const ensurePlanClaimGapForSender = (
  senderRoleId,
  claimTime,
  excludePlanId = null,
) => {
  const plans = getPlanRowsBySenderRoleId(senderRoleId);
  for (const plan of plans) {
    if (excludePlanId && Number(plan.id) === Number(excludePlanId)) continue;
    ensureSendClaimGap(normalizeTimeHHmm(plan.send_time, "06:00"), claimTime);
  }
};

const normalizePlanPayload = (data = {}, currentRow = null) => {
  const weekday = normalizeWeekday(
    data.weekday,
    currentRow ? Number(currentRow.weekday || 1) : 1,
  );
  const senderRoleId = String(
    data.senderRoleId || currentRow?.sender_role_id || "",
  ).trim();
  const targetRoleId = String(
    data.targetRoleId || currentRow?.target_role_id || "",
  ).trim();
  const sendMode = normalizeSendMode(
    data.sendMode,
    currentRow?.send_mode || "red",
  );
  const sendTime = normalizeSendTime(
    data.sendTime,
    currentRow?.send_time || "06:00",
  );
  if (!senderRoleId || !targetRoleId) {
    const err = new Error("senderRoleId and targetRoleId are required");
    err.status = 400;
    throw err;
  }
  if (senderRoleId === targetRoleId) {
    const err = new Error("target role cannot be the same as sender");
    err.status = 400;
    throw err;
  }

  const sender = getMemberRowByRoleId(senderRoleId);
  if (!sender || sender.is_active !== 1) {
    const err = new Error("sender member not found");
    err.status = 404;
    throw err;
  }
  const target = getMemberRowByRoleId(targetRoleId);
  if (!target || target.is_active !== 1) {
    const err = new Error("target member not found");
    err.status = 404;
    throw err;
  }

  if (sender.claim_enabled === 1) {
    ensureSendClaimGap(sendTime, normalizeTimeHHmm(sender.claim_time, "16:00"));
  }

  assertPlanConflict({
    weekday,
    senderRoleId,
    sendTime,
    excludeId: currentRow?.id || null,
  });

  assertPlanGapConflict({
    weekday,
    senderRoleId,
    targetRoleId,
    sendTime,
    excludeId: currentRow?.id || null,
  });

  return {
    weekday,
    senderRoleId,
    targetRoleId,
    sendMode,
    sendTime,
  };
};

const normalizeImportPackagePayload = (payload = {}) => {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    const err = new Error("invalid config package");
    err.status = 400;
    throw err;
  }

  const packageType = String(payload.type || "").trim();
  if (packageType && packageType !== CLUB_CAR_CONFIG_PACKAGE_TYPE) {
    const err = new Error("unsupported config package type");
    err.status = 400;
    throw err;
  }

  const version = Number(payload.version || CLUB_CAR_CONFIG_PACKAGE_VERSION);
  if (
    !Number.isInteger(version) ||
    version < 1 ||
    version > CLUB_CAR_CONFIG_PACKAGE_VERSION
  ) {
    const err = new Error("unsupported config package version");
    err.status = 400;
    throw err;
  }

  const clubInfo =
    payload.clubInfo &&
    typeof payload.clubInfo === "object" &&
    !Array.isArray(payload.clubInfo)
      ? payload.clubInfo
      : {};
  const configInfo =
    payload.config &&
    typeof payload.config === "object" &&
    !Array.isArray(payload.config)
      ? payload.config
      : {};

  return {
    type: packageType || CLUB_CAR_CONFIG_PACKAGE_TYPE,
    version,
    exportedAt: String(payload.exportedAt || ""),
    clubInfo: {
      clubId: String(clubInfo.clubId || "").trim(),
      clubName: String(clubInfo.clubName || "").trim(),
      leaderRoleId: String(clubInfo.leaderRoleId || "").trim(),
      leaderName: String(clubInfo.leaderName || "").trim(),
    },
    config: {
      enabled: configInfo.enabled,
      minColor: configInfo.minColor,
      maxRefreshTimes: configInfo.maxRefreshTimes,
      sendCron: configInfo.sendCron,
      claimCron: configInfo.claimCron,
      smsPushUrl: configInfo.smsPushUrl,
      smsMasterPhone: configInfo.smsMasterPhone,
    },
    members: Array.isArray(payload.members) ? payload.members : [],
    plans: Array.isArray(payload.plans) ? payload.plans : [],
  };
};

const assertImportPackageClubCompatible = (
  currentClubInfo,
  importedClubInfo,
) => {
  const currentClubId = String(currentClubInfo?.clubId || "").trim();
  const currentClubName = String(currentClubInfo?.clubName || "").trim();
  const importedClubId = String(importedClubInfo?.clubId || "").trim();
  const importedClubName = String(importedClubInfo?.clubName || "").trim();

  if (currentClubId && importedClubId && currentClubId !== importedClubId) {
    const err = new Error("config package club does not match current club");
    err.status = 400;
    throw err;
  }

  if (
    !currentClubId &&
    currentClubName &&
    importedClubName &&
    currentClubName !== importedClubName
  ) {
    const err = new Error("config package club does not match current club");
    err.status = 400;
    throw err;
  }
};

export const getDueSendPlansByTime = (now = new Date()) => {
  const weekday = getLocalWeekday(now);
  if (!weekday) return [];
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const rows = db
    .prepare(
      `
    SELECT * FROM club_car_send_plans
    WHERE is_active = 1
      AND weekday = ?
    ORDER BY id ASC
  `,
    )
    .all(weekday);

  return rows
    .map((row) => ({
      row,
      sender: getMemberRowByRoleId(row.sender_role_id),
      target: getMemberRowByRoleId(row.target_role_id),
    }))
    .filter((item) => {
      const sendMinutes = toMinutesOfDay(
        normalizeTimeHHmm(item.row.send_time, "06:00"),
      );
      if (currentMinutes < sendMinutes) return false;
      return currentMinutes - sendMinutes <= 30;
    })
    .filter((item) => item.sender && item.sender.is_active === 1)
    .filter((item) => item.target && item.target.is_active === 1)
    .filter((item) => item.sender.bound_bin_path)
    .filter((item) => !hasPlanSucceededToday(item.row, now))
    .filter((item) => checkSendPermission(item.sender, now).ok)
    .map((item) => mapPlan(item.row));
};

export const getDueMembersByTime = (type, now = new Date()) => {
  const currentHHmm = formatHHmm(now);
  if (type === "claim") {
    if (!isMondayToWednesday(now)) {
      return [];
    }
    const rows = getActiveBoundMemberRows();
    return rows
      .filter((row) => row.claim_enabled === 1)
      .filter(
        (row) => normalizeTimeHHmm(row.claim_time, "16:00") === currentHHmm,
      )
      .filter((row) => !isSameDayByIso(row.last_claim_at, now))
      .map(mapMember);
  }
  return [];
};

export const getClubCarConfig = () => mapConfig(getConfigRow());
export const getClubCarClubInfo = () => {
  backfillClubSnapshotAssetsIfNeeded();
  return mapClubInfo(getClubInfoRow());
};

export const exportClubCarConfigPackage = () => {
  const clubInfo = getClubCarClubInfo() || {};
  const configInfo = getClubCarConfig() || {};
  const members = getClubCarMembers({ activeOnly: true });
  const plans = getClubCarSendPlans();

  return {
    type: CLUB_CAR_CONFIG_PACKAGE_TYPE,
    version: CLUB_CAR_CONFIG_PACKAGE_VERSION,
    exportedAt: new Date().toISOString(),
    clubInfo: {
      clubId: clubInfo.clubId || "",
      clubName: clubInfo.clubName || "",
      leaderRoleId: clubInfo.leaderRoleId || "",
      leaderName: clubInfo.leaderName || "",
    },
    config: {
      enabled: !!configInfo.enabled,
      minColor: Number(configInfo.minColor ?? 4),
      maxRefreshTimes: Number(configInfo.maxRefreshTimes ?? 20),
      sendCron: configInfo.sendCron || "0 12 * * *",
      claimCron: configInfo.claimCron || "0 16 * * *",
      smsPushUrl: configInfo.smsPushUrl || DEFAULT_SPUG_SMS_PUSH_URL,
      smsMasterPhone: configInfo.smsMasterPhone || "",
      masterBinName: configInfo.masterBinName || "",
    },
    members: members.map((member) => ({
      roleId: member.roleId,
      name: member.name,
      targetRoleId: member.targetRoleId || "",
      sendTime: member.sendTime || "12:00",
      claimTime: member.claimTime || "16:00",
      claimEnabled: !!member.claimEnabled,
      phone: member.phone || "",
      boundBinName: member.boundBinName || "",
    })),
    plans: plans.map((plan) => ({
      weekday: Number(plan.weekday || 1),
      targetRoleId: plan.targetRoleId,
      senderRoleId: plan.senderRoleId,
      sendMode: plan.sendMode || "red",
      sendTime: plan.sendTime || "06:00",
    })),
    summary: {
      memberCount: members.length,
      planCount: plans.length,
    },
  };
};

export const getClubCarSendPlans = () => {
  const rows = db
    .prepare(
      `
    SELECT * FROM club_car_send_plans
    WHERE is_active = 1
    ORDER BY weekday ASC, send_time ASC, id ASC
  `,
    )
    .all();
  return rows.map(mapPlan);
};

export const getClubCarSendPlansByRoleId = (roleId) => {
  const normalizedRoleId = String(roleId || "").trim();
  if (!normalizedRoleId) return [];
  const rows = db
    .prepare(
      `
    SELECT * FROM club_car_send_plans
    WHERE is_active = 1
      AND (sender_role_id = ? OR target_role_id = ?)
    ORDER BY weekday ASC, send_time ASC, id ASC
  `,
    )
    .all(normalizedRoleId, normalizedRoleId);
  return rows.map(mapPlan);
};

export const createClubCarSendPlan = (data = {}) => {
  const payload = normalizePlanPayload(data);
  const now = new Date().toISOString();
  const result = db
    .prepare(
      `
    INSERT INTO club_car_send_plans (
      weekday, target_role_id, sender_role_id, send_mode, use_coupon, send_time, is_active, created_at, updated_at
    )
    VALUES (?, ?, ?, ?, 0, ?, 1, ?, ?)
  `,
    )
    .run(
      payload.weekday,
      payload.targetRoleId,
      payload.senderRoleId,
      payload.sendMode,
      payload.sendTime,
      now,
      now,
    );
  return mapPlan(getPlanRowById(result.lastInsertRowid));
};

export const updateClubCarSendPlan = (planId, data = {}) => {
  const currentRow = getPlanRowById(planId);
  if (!currentRow || currentRow.is_active !== 1) {
    const err = new Error("send plan not found");
    err.status = 404;
    throw err;
  }

  const payload = normalizePlanPayload(data, currentRow);
  const now = new Date().toISOString();
  db.prepare(
    `
    UPDATE club_car_send_plans
    SET weekday = ?, target_role_id = ?, sender_role_id = ?, send_mode = ?, use_coupon = 0, send_time = ?, updated_at = ?
    WHERE id = ?
  `,
  ).run(
    payload.weekday,
    payload.targetRoleId,
    payload.senderRoleId,
    payload.sendMode,
    payload.sendTime,
    now,
    planId,
  );

  return mapPlan(getPlanRowById(planId));
};

export const deleteClubCarSendPlan = (planId) => {
  const currentRow = getPlanRowById(planId);
  if (!currentRow) {
    const err = new Error("send plan not found");
    err.status = 404;
    throw err;
  }
  db.prepare("DELETE FROM club_car_send_plans WHERE id = ?").run(planId);
  return mapPlan(currentRow);
};

export const updateClubCarConfig = (data = {}) => {
  const now = new Date().toISOString();
  const current = getClubCarConfig();
  const payload = {
    enabled: data.enabled === undefined ? current.enabled : !!data.enabled,
    minColor: Number.isFinite(Number(data.minColor))
      ? Number(data.minColor)
      : current.minColor,
    maxRefreshTimes: Number.isFinite(Number(data.maxRefreshTimes))
      ? Number(data.maxRefreshTimes)
      : current.maxRefreshTimes,
    sendCron:
      typeof data.sendCron === "string" && data.sendCron.trim()
        ? data.sendCron.trim()
        : current.sendCron,
    claimCron:
      typeof data.claimCron === "string" && data.claimCron.trim()
        ? data.claimCron.trim()
        : current.claimCron,
    smsPushUrl: normalizePushUrl(
      data.smsPushUrl,
      current.smsPushUrl || DEFAULT_SPUG_SMS_PUSH_URL,
    ),
    smsMasterPhone: normalizePhone(
      data.smsMasterPhone ?? current.smsMasterPhone ?? "",
    ),
  };

  db.prepare(
    `
    UPDATE club_car_config
    SET enabled = ?, min_color = ?, max_refresh_times = ?, send_cron = ?, claim_cron = ?, sms_push_url = ?, sms_master_phone = ?, updated_at = ?
    WHERE id = 1
  `,
  ).run(
    payload.enabled ? 1 : 0,
    Math.max(1, Math.min(6, payload.minColor)),
    Math.max(1, Math.min(100, payload.maxRefreshTimes)),
    payload.sendCron,
    payload.claimCron,
    payload.smsPushUrl,
    payload.smsMasterPhone,
    now,
  );

  return getClubCarConfig();
};

export const saveMasterBin = async (file) => {
  if (!file) {
    const err = new Error("master bin file is required");
    err.status = 400;
    throw err;
  }

  const now = new Date().toISOString();
  const current = getClubCarConfig();
  const originalName = sanitizeFilename(file.originalname);
  const storedName = `master_${Date.now()}_${originalName}`;
  const destination = path.join(CLUB_MASTER_BIN_DIR, storedName);

  fs.renameSync(file.path, destination);

  if (current?.masterBinPath && current.masterBinPath !== destination) {
    removeFileIfExists(current.masterBinPath);
  }

  db.prepare(
    `
    UPDATE club_car_config
    SET master_bin_path = ?, master_bin_name = ?, updated_at = ?
    WHERE id = 1
  `,
  ).run(destination, originalName, now);

  const snapshot = await refreshClubSnapshotFromBin(destination);
  createRunLog(
    "snapshot",
    "success",
    `snapshot saved: ${snapshot.members.length} members`,
    {
      clubId: snapshot.clubId,
      clubName: snapshot.clubName,
      roleIds: snapshot.members.map((item) => item.roleId),
    },
  );

  return {
    config: getClubCarConfig(),
    clubInfo: getClubCarClubInfo(),
    memberTotal: snapshot.members.length,
  };
};

export const getClubCarMembers = ({ activeOnly = false } = {}) => {
  backfillClubSnapshotAssetsIfNeeded();
  const rows = activeOnly
    ? db
        .prepare(
          "SELECT * FROM club_car_members WHERE is_active = 1 ORDER BY power DESC, id ASC",
        )
        .all()
    : db
        .prepare(
          "SELECT * FROM club_car_members ORDER BY is_active DESC, power DESC, id ASC",
        )
        .all();
  return rows.map(mapMember);
};

export const syncClubMembersFromMaster = async () => {
  const cfg = getClubCarConfig();
  if (!cfg?.masterBinPath || !fs.existsSync(cfg.masterBinPath)) {
    const err = new Error("master bin is not configured");
    err.status = 400;
    throw err;
  }
  const clubInfo = getClubCarClubInfo();
  if (!clubInfo?.clubId && !clubInfo?.clubName) {
    const err = new Error(
      "club snapshot not found, please re-import master bin",
    );
    err.status = 400;
    throw err;
  }

  const members = getClubCarMembers();
  createRunLog(
    "sync",
    "success",
    `loaded ${members.length} members from saved snapshot`,
    {
      clubId: clubInfo.clubId,
      clubName: clubInfo.clubName,
      roleIds: members.map((item) => item.roleId),
    },
  );

  return {
    total: members.length,
    clubInfo,
    members,
  };
};

export const importClubCarConfigPackage = (payload = {}) => {
  const normalizedPayload = normalizeImportPackagePayload(payload);
  const currentClubInfo = getClubCarClubInfo() || {};
  assertImportPackageClubCompatible(
    currentClubInfo,
    normalizedPayload.clubInfo,
  );

  const activeMemberRows = db
    .prepare(
      `
    SELECT * FROM club_car_members
    WHERE is_active = 1
    ORDER BY power DESC, id ASC
  `,
    )
    .all();

  if (!activeMemberRows.length) {
    const err = new Error(
      "no active club members found, please sync members first",
    );
    err.status = 400;
    throw err;
  }

  const activeMemberMap = new Map(
    activeMemberRows.map((row) => [String(row.role_id), row]),
  );
  const importedMemberMap = new Map();
  let skippedMembers = 0;

  for (const item of normalizedPayload.members) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      skippedMembers += 1;
      continue;
    }

    const roleId = String(item.roleId || "").trim();
    if (!roleId || !activeMemberMap.has(roleId)) {
      skippedMembers += 1;
      continue;
    }

    let targetRoleId = String(item.targetRoleId || "").trim();
    if (
      !targetRoleId ||
      targetRoleId === roleId ||
      !activeMemberMap.has(targetRoleId)
    ) {
      targetRoleId = "";
    }

    importedMemberMap.set(roleId, {
      roleId,
      targetRoleId,
      sendTime: normalizeTimeHHmm(item.sendTime, "12:00"),
      claimTime: normalizeTimeHHmm(item.claimTime, "16:00"),
      claimEnabled: !!item.claimEnabled,
      phone: normalizePhone(item.phone || ""),
    });
  }

  const importedPlans = [];
  const importedPlanKeys = new Set();
  let skippedPlans = 0;

  for (const item of normalizedPayload.plans) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      skippedPlans += 1;
      continue;
    }

    const senderRoleId = String(item.senderRoleId || "").trim();
    const targetRoleId = String(item.targetRoleId || "").trim();
    if (
      !senderRoleId ||
      !targetRoleId ||
      senderRoleId === targetRoleId ||
      !activeMemberMap.has(senderRoleId) ||
      !activeMemberMap.has(targetRoleId)
    ) {
      skippedPlans += 1;
      continue;
    }

    const weekday = normalizeWeekday(item.weekday, 1);
    const sendMode = normalizeSendMode(item.sendMode, "red");
    const sendTime = normalizeSendTime(item.sendTime, "06:00");
    const dedupeKey = `${weekday}|${senderRoleId}|${sendTime}|${targetRoleId}|${sendMode}`;
    if (importedPlanKeys.has(dedupeKey)) {
      skippedPlans += 1;
      continue;
    }

    importedPlanKeys.add(dedupeKey);
    importedPlans.push({
      weekday,
      senderRoleId,
      targetRoleId,
      sendMode,
      sendTime,
    });
  }

  const now = new Date().toISOString();
  const resetActiveMembers = db.prepare(`
    UPDATE club_car_members
    SET target_role_id = NULL, send_time = '12:00', claim_time = '16:00', claim_enabled = 0, phone = NULL, updated_at = ?
    WHERE is_active = 1
  `);
  const applyImportedMember = db.prepare(`
    UPDATE club_car_members
    SET target_role_id = ?, send_time = ?, claim_time = ?, claim_enabled = ?, phone = ?, updated_at = ?
    WHERE role_id = ? AND is_active = 1
  `);

  const tx = db.transaction(() => {
    updateClubCarConfig(normalizedPayload.config);
    db.prepare("DELETE FROM club_car_send_plans").run();
    resetActiveMembers.run(now);

    for (const memberConfig of importedMemberMap.values()) {
      applyImportedMember.run(
        memberConfig.targetRoleId || null,
        memberConfig.sendTime,
        memberConfig.claimTime,
        memberConfig.claimEnabled ? 1 : 0,
        memberConfig.phone || null,
        now,
        memberConfig.roleId,
      );
    }

    for (const plan of importedPlans) {
      createClubCarSendPlan(plan);
    }
  });

  tx();

  const summary = {
    importedMembers: importedMemberMap.size,
    skippedMembers,
    importedPlans: importedPlans.length,
    skippedPlans,
    activeMembers: activeMemberRows.length,
  };

  createRunLog(
    "config_import",
    skippedMembers > 0 || skippedPlans > 0 ? "partial" : "success",
    `config package imported: ${summary.importedMembers} member(s), ${summary.importedPlans} plan(s)`,
    {
      ...summary,
      clubId: currentClubInfo.clubId || "",
      clubName: currentClubInfo.clubName || "",
      exportedAt: normalizedPayload.exportedAt,
    },
  );

  return {
    ...summary,
    config: getClubCarConfig(),
  };
};

export const updateClubMemberPassword = async (memberId, plainPassword) => {
  const member = getMemberRowById(memberId);
  if (!member) {
    const err = new Error("member not found");
    err.status = 404;
    throw err;
  }
  const password = String(plainPassword || "").trim();
  if (password.length < 6) {
    const err = new Error("password length must be at least 6");
    err.status = 400;
    throw err;
  }
  const hash = await bcrypt.hash(password, 10);
  db.prepare(
    "UPDATE club_car_members SET password_hash = ?, updated_at = ? WHERE id = ?",
  ).run(hash, new Date().toISOString(), memberId);
  return mapMember(getMemberRowById(memberId));
};

export const setClubMemberPasswordByRole = async (roleId, plainPassword) => {
  const row = getMemberRowByRoleId(roleId);
  if (!row || row.is_active !== 1) {
    const err = new Error("member not found");
    err.status = 404;
    throw err;
  }
  if (row.password_hash) {
    const err = new Error("password already set, please login to change it");
    err.status = 400;
    throw err;
  }
  return updateClubMemberPassword(row.id, plainPassword);
};

export const updateClubMemberPasswordByRole = async (
  roleId,
  currentPassword,
  newPassword,
) => {
  const row = getMemberRowByRoleId(roleId);
  if (!row || row.is_active !== 1 || !row.password_hash) {
    const err = new Error("member password is not initialized");
    err.status = 400;
    throw err;
  }
  const ok = await bcrypt.compare(
    String(currentPassword || ""),
    row.password_hash,
  );
  if (!ok) {
    const err = new Error("current password is incorrect");
    err.status = 401;
    throw err;
  }
  return updateClubMemberPassword(row.id, newPassword);
};

export const updateClubMemberSchedule = (memberId, data = {}) => {
  const row = getMemberRowById(memberId);
  if (!row) {
    const err = new Error("member not found");
    err.status = 404;
    throw err;
  }

  const sendTime = normalizeTimeHHmm(
    data.sendTime,
    normalizeTimeHHmm(row.send_time, "12:00"),
  );
  const claimTime = normalizeTimeHHmm(row.claim_time, "16:00");
  const claimEnabled = row.claim_enabled === 1;
  if (claimEnabled) {
    ensureSendClaimGap(sendTime, claimTime);
  }

  const now = new Date().toISOString();
  db.prepare(
    `
    UPDATE club_car_members
    SET send_time = ?, updated_at = ?
    WHERE id = ?
  `,
  ).run(sendTime, now, memberId);

  return mapMember(getMemberRowById(memberId));
};

export const updateClubMemberPhone = (memberId, phone = "") => {
  const row = getMemberRowById(memberId);
  if (!row) {
    const err = new Error("member not found");
    err.status = 404;
    throw err;
  }

  const normalizedPhone = normalizePhone(phone);
  const now = new Date().toISOString();
  db.prepare(
    `
    UPDATE club_car_members
    SET phone = ?, updated_at = ?
    WHERE id = ?
  `,
  ).run(normalizedPhone || null, now, memberId);

  return mapMember(getMemberRowById(memberId));
};

export const updateClubMemberScheduleByRole = (roleId, data = {}) => {
  const row = getMemberRowByRoleId(roleId);
  if (!row || row.is_active !== 1) {
    const err = new Error("member not found");
    err.status = 404;
    throw err;
  }

  const claimEnabled =
    data.claimEnabled === undefined
      ? row.claim_enabled === 1
      : !!data.claimEnabled;
  const claimTime = normalizeTimeHHmm(
    data.claimTime,
    normalizeTimeHHmm(row.claim_time, "16:00"),
  );

  if (claimEnabled) {
    ensurePlanClaimGapForSender(roleId, claimTime);
  }

  const now = new Date().toISOString();
  db.prepare(
    `
    UPDATE club_car_members
    SET claim_enabled = ?, claim_time = ?, updated_at = ?
    WHERE id = ?
  `,
  ).run(claimEnabled ? 1 : 0, claimTime, now, row.id);

  return mapMember(getMemberRowById(row.id));
};

export const batchUpdateClubMemberClaimSchedule = ({
  roleIds = [],
  claimEnabled = false,
  claimTime = "16:00",
} = {}) => {
  const normalizedRoleIds = [
    ...new Set(
      (Array.isArray(roleIds) ? roleIds : [])
        .map((item) => String(item || "").trim())
        .filter(Boolean),
    ),
  ];

  const normalizedClaimEnabled = !!claimEnabled;
  const normalizedClaimTime = normalizeTimeHHmm(claimTime, "16:00");
  const now = new Date().toISOString();

  const activeBoundMembers = getActiveBoundMemberRows();
  const boundRoleIdSet = new Set(
    activeBoundMembers.map((member) => String(member.role_id)),
  );

  const tx = db.transaction(() => {
    for (const member of activeBoundMembers) {
      const roleId = String(member.role_id);
      const enabled = normalizedRoleIds.includes(roleId);
      if (enabled) {
        ensurePlanClaimGapForSender(roleId, normalizedClaimTime);
      }
      db.prepare(
        `
        UPDATE club_car_members
        SET claim_enabled = ?, claim_time = ?, updated_at = ?
        WHERE role_id = ?
      `,
      ).run(enabled ? 1 : 0, normalizedClaimTime, now, roleId);
    }
  });

  for (const roleId of normalizedRoleIds) {
    if (!boundRoleIdSet.has(roleId)) {
      const err = new Error(`member ${roleId} is not bound`);
      err.status = 400;
      throw err;
    }
  }

  tx();

  return getClubCarMembers({ activeOnly: true });
};

export const updateClubMemberTarget = (memberId, targetRoleId) => {
  const member = getMemberRowById(memberId);
  if (!member) {
    const err = new Error("member not found");
    err.status = 404;
    throw err;
  }
  let normalizedTarget = String(targetRoleId || "").trim();
  if (normalizedTarget && normalizedTarget === String(member.role_id)) {
    const err = new Error("target role cannot be self");
    err.status = 400;
    throw err;
  }
  if (normalizedTarget) {
    const target = getMemberRowByRoleId(normalizedTarget);
    if (!target) {
      const err = new Error("target member not found");
      err.status = 404;
      throw err;
    }
  } else {
    normalizedTarget = null;
  }

  db.prepare(
    "UPDATE club_car_members SET target_role_id = ?, updated_at = ? WHERE id = ?",
  ).run(normalizedTarget, new Date().toISOString(), memberId);

  return mapMember(getMemberRowById(memberId));
};

export const clearClubMemberBindingById = (memberId) => {
  const row = getMemberRowById(memberId);
  if (!row) {
    const err = new Error("member not found");
    err.status = 404;
    throw err;
  }
  return clearClubMemberBindingRow(row);
};

export const clearClubMemberBinReferenceByRoleId = (roleId, options = {}) => {
  const normalizedRoleId = String(roleId || "").trim();
  if (!normalizedRoleId) return null;
  const row = getMemberRowByRoleId(normalizedRoleId);
  if (!row) return null;

  const expectedPath = String(options.expectedPath || "").trim();
  if (
    expectedPath &&
    normalizePathForCompare(row.bound_bin_path) !==
      normalizePathForCompare(expectedPath)
  ) {
    return mapMember(row);
  }

  return clearClubMemberBindingRow(row);
};

export const bindClubMemberBinReferenceByRoleId = (
  roleId,
  filePath,
  fileName = "",
) => {
  return persistManagedMemberBin({
    roleId,
    sourcePath: filePath,
    fileName,
    moveSource: false,
  });
};

export const bindClubMemberBinByRoleId = (roleId, file) => {
  const row = getMemberRowByRoleId(roleId);
  if (!row) {
    const err = new Error("member not found");
    err.status = 404;
    throw err;
  }
  if (!file) {
    const err = new Error("bin file is required");
    err.status = 400;
    throw err;
  }
  return persistManagedMemberBin({
    roleId,
    sourcePath: file.path,
    fileName: file.originalname,
    moveSource: true,
  });
};

export const authenticateClubMember = async ({ roleId, password }) => {
  const normalizedRoleId = String(roleId || "").trim();
  const plainPassword = String(password || "");
  if (!normalizedRoleId || !plainPassword) {
    const err = new Error("roleId and password are required");
    err.status = 400;
    throw err;
  }
  const row = db
    .prepare(
      `
    SELECT * FROM club_car_members
    WHERE role_id = ? AND is_active = 1
  `,
    )
    .get(normalizedRoleId);
  if (!row || !row.password_hash) {
    const err = new Error("member password is not initialized or invalid");
    err.status = 401;
    throw err;
  }
  const ok = await bcrypt.compare(plainPassword, row.password_hash);
  if (!ok) {
    const err = new Error("invalid roleId or password");
    err.status = 401;
    throw err;
  }
  const token = jwt.sign(
    {
      scope: CLUB_MEMBER_TOKEN_SCOPE,
      roleId: String(row.role_id),
      memberId: row.id,
    },
    config.jwtSecret,
    { expiresIn: CLUB_MEMBER_TOKEN_EXPIRES_IN },
  );
  return {
    token,
    member: mapMember(row),
  };
};

export const verifyClubMemberToken = (authHeader) => {
  const bearer = String(authHeader || "").trim();
  const token = bearer.startsWith("Bearer ") ? bearer.slice(7) : bearer;
  if (!token) {
    const err = new Error("member token is required");
    err.status = 401;
    throw err;
  }
  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret);
  } catch {
    const err = new Error("invalid member token");
    err.status = 401;
    throw err;
  }
  if (
    !payload ||
    payload.scope !== CLUB_MEMBER_TOKEN_SCOPE ||
    !payload.roleId
  ) {
    const err = new Error("invalid member token scope");
    err.status = 401;
    throw err;
  }
  const member = getMemberRowByRoleId(payload.roleId);
  if (!member || member.is_active !== 1) {
    const err = new Error("member not found or inactive");
    err.status = 401;
    throw err;
  }
  return mapMember(member);
};

export const getClubCarRunLogs = (limit = 50) => {
  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
  const rows = db
    .prepare("SELECT * FROM club_car_run_logs ORDER BY id DESC LIMIT ?")
    .all(safeLimit);
  return rows.map(mapRunLog);
};

export const getClubCarRunLogsByRoleId = (roleId, limit = 50) => {
  const normalizedRoleId = String(roleId || "").trim();
  if (!normalizedRoleId) return [];

  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
  const rows = db
    .prepare("SELECT * FROM club_car_run_logs ORDER BY id DESC LIMIT ?")
    .all(safeLimit);
  const allowedPlanIds = new Set(
    db
      .prepare(
        `
      SELECT id FROM club_car_send_plans
      WHERE is_active = 1
        AND (sender_role_id = ? OR target_role_id = ?)
    `,
      )
      .all(normalizedRoleId, normalizedRoleId)
      .map((row) => Number(row.id)),
  );

  return rows.map(mapRunLog).filter((log) => {
    const detailItems = Array.isArray(log?.detail?.detail)
      ? log.detail.detail
      : [];
    return detailItems.some((item) =>
      allowedPlanIds.has(Number(item?.planId || 0)),
    );
  });
};

const normalizeStatDate = (value = "") => {
  const text = String(value || "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : "";
};

export const getClubCarRevivePillDailyStats = ({
  date = "",
  startDate = "",
  endDate = "",
  roleId = "",
  limit = 200,
} = {}) => {
  const safeLimit = Math.max(1, Math.min(1000, Number(limit) || 200));
  const statDate = normalizeStatDate(date);
  const normalizedStartDate = normalizeStatDate(startDate);
  const normalizedEndDate = normalizeStatDate(endDate);
  const normalizedRoleId = String(roleId || "").trim();

  let sql = `
    SELECT * FROM club_car_revive_pill_daily_stats
  `;
  const conditions = [];
  const params = [];

  if (statDate) {
    conditions.push("stat_date = ?");
    params.push(statDate);
  } else {
    if (normalizedStartDate) {
      conditions.push("stat_date >= ?");
      params.push(normalizedStartDate);
    }
    if (normalizedEndDate) {
      conditions.push("stat_date <= ?");
      params.push(normalizedEndDate);
    }
  }

  if (normalizedRoleId) {
    conditions.push("role_id = ?");
    params.push(normalizedRoleId);
  }

  if (conditions.length) {
    sql += ` WHERE ${conditions.join(" AND ")}`;
  }

  sql += `
    ORDER BY stat_date DESC, revive_pill_count DESC, sampled_at DESC, id DESC
    LIMIT ?
  `;
  params.push(safeLimit);

  const rows = db.prepare(sql).all(...params);
  return rows.map(mapRevivePillDailyStat);
};

export const getClubCarRevivePillDailyStatsByRoleId = ({
  roleId,
  date = "",
  startDate = "",
  endDate = "",
  limit = 200,
} = {}) => {
  const normalizedRoleId = String(roleId || "").trim();
  if (!normalizedRoleId) return [];

  return getClubCarRevivePillDailyStats({
    roleId: normalizedRoleId,
    date,
    startDate,
    endDate,
    limit,
  });
};

export const sampleClubCarMemberRevivePillCount = async (
  memberIdOrRoleId,
  options = {},
) => {
  const key = String(memberIdOrRoleId || "").trim();
  if (!key) {
    const err = new Error("member is required");
    err.status = 400;
    throw err;
  }

  const row = getMemberRowById(key) || getMemberRowByRoleId(key);
  if (!row || row.is_active !== 1) {
    const err = new Error("member not found or inactive");
    err.status = 404;
    throw err;
  }
  if (!row.bound_bin_path) {
    const err = new Error("member bin is not bound");
    err.status = 400;
    throw err;
  }
  const resolvedBinPath = resolveExistingClubCarBinPath(row.bound_bin_path);
  if (!resolvedBinPath) {
    const err = new Error("member bin file not found, please rebind BIN");
    err.status = 404;
    throw err;
  }
  updateMemberBinPathIfMoved(row, resolvedBinPath);

  const sampledAt = options.now instanceof Date ? options.now : new Date();
  const sampledAtIso = sampledAt.toISOString();
  const roleInfoResp = await withWsClientFromBin(
    resolvedBinPath,
    async (client) => {
      return client.sendWithPromise("role_getroleinfo", {}, 10000);
    },
  );
  const revivePillCount = readRevivePillCount(roleInfoResp);
  return recordRevivePillDailyStat({
    roleId: row.role_id,
    name: row.name,
    count: revivePillCount,
    sampledAt: sampledAtIso,
    runType: options.runType || "revive_pill_manual",
    planId: null,
  });
};

export const sampleAllClubCarMemberRevivePillCounts = async (options = {}) => {
  const memberRows = getActiveBoundMemberRows();
  const detail = [];
  let successCount = 0;

  for (const row of memberRows) {
    try {
      const stat = await sampleClubCarMemberRevivePillCount(row.id, {
        ...options,
        runType: options.runType || "revive_pill_manual_batch",
      });
      detail.push({
        roleId: String(row.role_id),
        name: row.name,
        success: true,
        revivePillCount: stat.revivePillCount,
        sampledAt: stat.sampledAt,
      });
      successCount += 1;
    } catch (error) {
      detail.push({
        roleId: String(row.role_id),
        name: row.name,
        success: false,
        error: error?.message || String(error),
      });
    }
    await sleep(500);
  }

  return {
    totalMembers: memberRows.length,
    successCount,
    failedCount: detail.filter((item) => !item.success).length,
    detail,
  };
};

const sortCarsForSend = (cars = []) =>
  [...cars]
    .filter((car) => Number(car?.sendAt || 0) === 0)
    .sort((left, right) => {
      const colorDiff = Number(right?.color || 0) - Number(left?.color || 0);
      if (colorDiff !== 0) return colorDiff;
      return Number(left?.slot || 0) - Number(right?.slot || 0);
    });

const meetsPlanSendMode = (car, sendMode) => {
  if (sendMode === "no_refresh") return true;
  const color = Number(car?.color || 0);
  if (sendMode === "gold") {
    return color >= 6;
  }
  if (sendMode === "red") {
    return color >= 5;
  }
  if (sendMode === "orange") {
    return color >= 4;
  }
  return color >= 5;
};

const updatePlanLastRunAt = (planId, isoText) => {
  db.prepare(
    "UPDATE club_car_send_plans SET last_run_at = ?, updated_at = ? WHERE id = ?",
  ).run(isoText, isoText, planId);
};

const getPlanExecutionStatus = (planEntry) => {
  if (planEntry?.completed && Number(planEntry?.sent || 0) > 0)
    return "completed";
  if (Number(planEntry?.sent || 0) > 0) return "partial";
  if (Array.isArray(planEntry?.errors) && planEntry.errors.length > 0)
    return "failed";
  if (planEntry?.skippedReason) return "failed";
  return "waiting";
};

const buildFailureReasonText = (planEntry = {}) => {
  const reasons = [];
  if (planEntry.skippedReason) reasons.push(planEntry.skippedReason);
  if (Array.isArray(planEntry.errors)) reasons.push(...planEntry.errors);
  if (!reasons.length && !planEntry.sent) reasons.push("send failed");
  return [
    ...new Set(
      reasons.map((item) => String(item || "").trim()).filter(Boolean),
    ),
  ].join("; ");
};

const shouldNotifyPlanFailure = (planEntry = {}) => {
  const status = getPlanExecutionStatus(planEntry);
  return status === "failed" || status === "partial";
};

const formatAlertTime = (date = new Date()) => {
  try {
    return date.toLocaleString("zh-CN", { hour12: false });
  } catch {
    return date.toISOString();
  }
};

const pushSpugWechat = async ({ url, escortName, senderName, reason }) => {
  const pushUrl = normalizePushUrl(url);

  const requestUrl = new URL(pushUrl);
  requestUrl.searchParams.set("key1", String(escortName || ""));
  requestUrl.searchParams.set("key2", String(senderName || ""));
  requestUrl.searchParams.set("key3", String(reason || ""));

  const response = await fetch(requestUrl, { method: "GET" });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(
      `spug wechat push failed: ${response.status} ${text.slice(0, 200)}`,
    );
  }

  return {
    skipped: false,
    status: response.status,
    response: text.slice(0, 500),
  };
};

const notifyClubCarSendFailure = async ({
  cfg,
  plan,
  planEntry,
  senderRow,
  targetRow,
  now,
}) => {
  if (!shouldNotifyPlanFailure(planEntry)) return null;
  if (hasPlanWechatNotifiedForDate(plan.id, now)) {
    planEntry.wechatNotifySkipped = true;
    planEntry.wechatNotifySkippedReason = "already notified today";
    return { skipped: true, reason: "already notified today" };
  }

  const senderText =
    `${planEntry.senderName || planEntry.senderRoleId || "-"} ${planEntry.sendTime || ""}`.trim();
  const targetText =
    `${planEntry.targetName || planEntry.targetRoleId || "-"}`.trim();
  const reason = buildFailureReasonText(planEntry) || "unknown failure";
  const result = await pushSpugWechat({
    url: cfg.smsPushUrl,
    escortName: targetText,
    senderName: senderText,
    reason,
  });

  planEntry.wechatNotified = !result.skipped;
  return result;
};

export const testClubCarWechatNotification = async () => {
  const cfg = getClubCarConfig();

  return pushSpugWechat({
    url: cfg.smsPushUrl,
    escortName: "护送人测试",
    senderName: `发车人测试 ${formatAlertTime()}`,
    reason: "这是一条微信公众号推送测试",
  });
};

const updatePlanLastAttempt = (planId, isoText, planEntry) => {
  const status = getPlanExecutionStatus(planEntry);
  const detailText = JSON.stringify(planEntry || null);

  db.prepare(
    `
    UPDATE club_car_send_plans
    SET last_attempt_at = ?, last_result_status = ?, last_result_detail = ?, updated_at = ?
    WHERE id = ?
  `,
  ).run(isoText, status, detailText, isoText, planId);

  db.prepare(
    `
    INSERT INTO club_car_plan_run_logs (plan_id, status, detail, created_at)
    VALUES (?, ?, ?, ?)
  `,
  ).run(planId, status, detailText, isoText);

  db.prepare(
    `
    DELETE FROM club_car_plan_run_logs
    WHERE plan_id = ?
      AND id NOT IN (
        SELECT id FROM club_car_plan_run_logs
        WHERE plan_id = ?
        ORDER BY created_at DESC, id DESC
        LIMIT 10
      )
  `,
  ).run(planId, planId);
};

const prepareCarForPlan = async ({
  client,
  car,
  tickets,
  sendMode,
  maxRefreshTimes,
  minColor = 4,
}) => {
  const candidate = { ...(car || {}) };
  let attempts = 0;
  let currentTickets = tickets;

  if (sendMode === "no_refresh") {
    if (meetsNoRefreshSendMode(candidate, minColor)) {
      return {
        car: candidate,
        tickets: currentTickets,
        refreshAttempts: attempts,
        reason: "",
        stopReason: "当前已是橙车及以上，直接发车",
        matchedRewards: [],
      };
    }
  }

  while (
    (sendMode === "no_refresh"
      ? !meetsNoRefreshSendMode(candidate, minColor)
      : !meetsPlanSendMode(candidate, sendMode)) &&
    attempts < maxRefreshTimes
  ) {
    const refreshResp = await client.sendWithPromise(
      "car_refresh",
      { carId: String(candidate.id) },
      10000,
    );
    const refreshData =
      refreshResp?.car || refreshResp?.body?.car || refreshResp;
    updateCarFromResponse(candidate, refreshData);
    attempts += 1;
    await sleep(300);

    try {
      const roleInfoResp = await client.sendWithPromise(
        "role_getroleinfo",
        {},
        8000,
      );
      currentTickets = readRefreshTicketCount(roleInfoResp);
    } catch {
      // keep previous ticket count
    }
  }

  if (
    sendMode === "no_refresh" &&
    !meetsNoRefreshSendMode(candidate, minColor)
  ) {
    return {
      car: null,
      tickets: currentTickets,
      refreshAttempts: attempts,
      reason: "target quality not reached",
      stopReason: "",
      matchedRewards: [],
    };
  }

  if (sendMode !== "no_refresh" && !meetsPlanSendMode(candidate, sendMode)) {
    return {
      car: null,
      tickets: currentTickets,
      refreshAttempts: attempts,
      reason: "target quality not reached",
      stopReason: "",
      matchedRewards: [],
    };
  }

  const color = Number(candidate?.color || 0);
  const matchedRewards = [];

  let stopReason = "";
  if (sendMode === "no_refresh") {
    stopReason =
      attempts > 0 ? "已刷到橙车及以上" : "当前已是橙车及以上，直接发车";
  } else if (sendMode === "gold") {
    stopReason = "刷到金车";
  } else if (sendMode === "orange" && color >= 4) {
    stopReason = "刷到橙车";
  } else if (sendMode === "red" && color >= 5) {
    stopReason = "刷到红车";
  }

  return {
    car: candidate,
    tickets: currentTickets,
    refreshAttempts: attempts,
    reason: "",
    stopReason,
    matchedRewards,
  };
};

export const runClubCarSend = async (options = {}) => {
  const now = options.now instanceof Date ? options.now : new Date();
  const nowIso = now.toISOString();
  const runType = options.runType || "send";
  const cfg = getClubCarConfig();
  const plans =
    Array.isArray(options.planIds) && options.planIds.length > 0
      ? options.planIds
          .map((planId) => getPlanRowById(planId))
          .filter((row) => row && row.is_active === 1)
          .map(mapPlan)
      : getDueSendPlansByTime(now);

  if (!plans.length) {
    const summary = {
      totalPlans: 0,
      sentCars: 0,
      message: "no due send plans",
    };
    createRunLog(runType, "success", summary.message, summary);
    return summary;
  }

  const detail = [];
  let sentCars = 0;

  for (const plan of plans) {
    const senderRow = getMemberRowByRoleId(plan.senderRoleId);
    const targetRow = getMemberRowByRoleId(plan.targetRoleId);
    const priorRefreshAttempts = getPlanRefreshAttemptsForDate(plan.id, now);
    const planEntry = {
      planId: plan.id,
      senderRoleId: plan.senderRoleId,
      senderName: plan.sender?.name || senderRow?.name || plan.senderRoleId,
      targetRoleId: plan.targetRoleId,
      targetName: plan.target?.name || targetRow?.name || plan.targetRoleId,
      sendMode: plan.sendMode,
      sendTime: plan.sendTime,
      sent: 0,
      totalIdleCars: 0,
      completed: false,
      skippedReason: "",
      priorRefreshAttempts,
      runRefreshAttempts: 0,
      refreshAttempts: priorRefreshAttempts,
      revivePillCount: null,
      revivePillSampledAt: "",
      preSendClaimed: 0,
      preSendResearchLevel: 0,
      preSendResearchUpgraded: 0,
      preSendResearchRewardClaimed: false,
      sentCarsDetail: [],
      errors: [],
    };
    const finishPlanAttempt = async () => {
      try {
        const smsResult = await notifyClubCarSendFailure({
          cfg,
          plan,
          planEntry,
          senderRow,
          targetRow,
          now,
        });
        if (smsResult?.skipped) {
          planEntry.smsNotifySkippedReason = smsResult.reason || "";
        }
      } catch (error) {
        planEntry.smsNotifyError = error?.message || String(error);
      }
      detail.push(planEntry);
      updatePlanLastAttempt(plan.id, nowIso, planEntry);
    };

    if (!senderRow || senderRow.is_active !== 1) {
      planEntry.skippedReason = "sender is inactive";
      await finishPlanAttempt();
      continue;
    }

    if (!senderRow.bound_bin_path) {
      planEntry.skippedReason = "sender bin is not bound";
      await finishPlanAttempt();
      continue;
    }

    if (!targetRow || targetRow.is_active !== 1) {
      planEntry.skippedReason = "target is inactive";
      await finishPlanAttempt();
      continue;
    }

    const permission = checkSendPermission(senderRow, now);
    if (!permission.ok) {
      planEntry.skippedReason = permission.reason;
      await finishPlanAttempt();
      continue;
    }

    try {
      await withWsClientFromBin(senderRow.bound_bin_path, async (client) => {
        let roleInfoResp = null;
        let tickets = 0;
        try {
          roleInfoResp = await client.sendWithPromise(
            "role_getroleinfo",
            {},
            10000,
          );
          tickets = readRefreshTicketCount(roleInfoResp);
          const stat = sampleRevivePillDailyStatFromRoleInfo({
            roleInfoResp,
            roleId: plan.senderRoleId,
            name: plan.sender?.name || senderRow?.name || plan.senderRoleId,
            sampledAt: nowIso,
            runType,
            planId: plan.id,
          });
          planEntry.revivePillCount = stat.revivePillCount;
          planEntry.revivePillSampledAt = stat.sampledAt;
        } catch {
          tickets = 0;
        }

        let carResp = await client.sendWithPromise("car_getrolecar", {}, 10000);
        let cars = normalizeCars(carResp?.body ?? carResp);
        let idleCars = sortCarsForSend(cars);
        planEntry.totalIdleCars = idleCars.length;

        if (!idleCars.length) {
          const prepareResult = await prepareCarsBeforeSend(
            client,
            planEntry,
            nowIso,
          );
          planEntry.preSendClaimed = prepareResult.claimed;
          planEntry.preSendResearchLevel = prepareResult.researchLevel;
          planEntry.preSendResearchUpgraded = prepareResult.researchUpgraded;
          planEntry.preSendResearchRewardClaimed =
            prepareResult.researchRewardClaimed;

          carResp = await client.sendWithPromise("car_getrolecar", {}, 10000);
          cars = normalizeCars(carResp?.body ?? carResp);
          idleCars = sortCarsForSend(cars);
          planEntry.totalIdleCars = idleCars.length;

          if (!idleCars.length) {
            planEntry.skippedReason =
              prepareResult.claimed > 0
                ? "claimed cars but still no idle cars"
                : "no idle cars";
            planEntry.completed = true;
            updatePlanLastRunAt(plan.id, nowIso);
            return;
          }
        }

        let currentTickets = tickets;
        let targetQualityReached = false;

        let usedHelperForAnyCar = false;

        for (const idleCar of idleCars) {
          const remainingRefreshTimes = Math.max(
            0,
            Number(cfg.maxRefreshTimes || 0) - planEntry.refreshAttempts,
          );
          const prepared = await prepareCarForPlan({
            client,
            car: idleCar,
            tickets: currentTickets,
            sendMode: plan.sendMode,
            maxRefreshTimes: remainingRefreshTimes,
            minColor: cfg.minColor,
          });
          currentTickets = prepared.tickets;
          planEntry.runRefreshAttempts += prepared.refreshAttempts;
          planEntry.refreshAttempts += prepared.refreshAttempts;

          if (!prepared.car) {
            if (!targetQualityReached && prepared.reason) {
              planEntry.skippedReason = prepared.reason;
            }
            continue;
          }

          targetQualityReached = true;

          try {
            const helperId =
              Number(prepared.car?.color || 0) >= 5
                ? String(plan.targetRoleId)
                : "0";
            await client.sendWithPromise(
              "car_send",
              {
                carId: String(prepared.car.id),
                helperId,
                text: "",
                isUpgrade: false,
              },
              10000,
            );
            if (helperId !== "0") {
              usedHelperForAnyCar = true;
            }
            planEntry.sent += 1;
            sentCars += 1;
            planEntry.sentCarsDetail.push({
              carId: String(prepared.car.id),
              color: Number(prepared.car?.color || 0),
              stopReason: prepared.stopReason || "",
              matchedRewards: prepared.matchedRewards || [],
            });
            await sleep(300);
          } catch (error) {
            planEntry.errors.push(
              `car ${prepared.car.id}: ${error?.message || error}`,
            );
          }
        }

        if (planEntry.sent > 0) {
          if (usedHelperForAnyCar) {
            updateMemberHelpAt(plan.targetRoleId, nowIso);
          }
          updateMemberSendAt(plan.senderRoleId, nowIso);
        }

        if (planEntry.sent === planEntry.totalIdleCars) {
          planEntry.completed = true;
          updatePlanLastRunAt(plan.id, nowIso);
        } else if (planEntry.sent > 0) {
          planEntry.skippedReason = `partial sent ${planEntry.sent}/${planEntry.totalIdleCars}`;
        } else if (!planEntry.skippedReason) {
          planEntry.skippedReason = "no suitable car found";
        }
      });
    } catch (error) {
      planEntry.errors.push(String(error?.message || error));
    }

    await finishPlanAttempt();
    await sleep(800);
  }

  const failedPlans = detail.filter((item) =>
    shouldNotifyPlanFailure(item),
  ).length;
  const summary = {
    totalPlans: plans.length,
    failedPlans,
    sentCars,
    detail,
  };
  createRunLog(
    runType,
    failedPlans > 0 ? "partial" : "success",
    `send run finished: ${sentCars} cars sent, ${failedPlans} plan(s) failed`,
    summary,
  );
  return summary;
};

export const runClubCarClaim = async (options = {}) => {
  const now = options.now instanceof Date ? options.now : new Date();
  const nowIso = now.toISOString();
  const runType = options.runType || "claim";
  const memberRows = getActiveBoundMemberRows(options.memberRoleIds);
  const members = memberRows.map(mapMember);
  if (!members.length) {
    const summary = {
      totalMembers: 0,
      claimedCars: 0,
      message: "no active bound members",
    };
    createRunLog(runType, "success", summary.message, summary);
    return summary;
  }

  const detail = [];
  let claimedCars = 0;

  for (const member of members) {
    const rawMember = getMemberRowByRoleId(member.roleId);
    const memberEntry = {
      roleId: member.roleId,
      name: member.name,
      claimed: 0,
      researchLevel: 0,
      researchUpgraded: 0,
      researchRewardClaimed: false,
      revivePillCount: null,
      revivePillSampledAt: "",
      skippedReason: "",
      errors: [],
    };

    if (rawMember.claim_enabled !== 1) {
      memberEntry.skippedReason = "claim is disabled";
      detail.push(memberEntry);
      continue;
    }

    if (isSameDayByIso(rawMember.last_claim_at, now) && options.memberRoleIds) {
      memberEntry.skippedReason = "already claimed today";
      detail.push(memberEntry);
      continue;
    }

    try {
      await withWsClientFromBin(rawMember.bound_bin_path, async (client) => {
        try {
          const roleInfoResp = await client.sendWithPromise(
            "role_getroleinfo",
            {},
            10000,
          );
          const stat = sampleRevivePillDailyStatFromRoleInfo({
            roleInfoResp,
            roleId: member.roleId,
            name: member.name,
            sampledAt: nowIso,
            runType,
          });
          memberEntry.revivePillCount = stat.revivePillCount;
          memberEntry.revivePillSampledAt = stat.sampledAt;
        } catch (error) {
          memberEntry.errors.push(
            `read revive pill count failed: ${error?.message || error}`,
          );
        }

        const carResp = await client.sendWithPromise(
          "car_getrolecar",
          {},
          10000,
        );
        memberEntry.researchLevel = readCarResearchLevel(carResp);
        const cars = normalizeCars(carResp?.body ?? carResp);
        for (const car of cars) {
          if (!canClaimCar(car)) continue;
          try {
            await client.sendWithPromise(
              "car_claim",
              { carId: String(car.id) },
              10000,
            );
            memberEntry.claimed += 1;
            claimedCars += 1;
          } catch (error) {
            memberEntry.errors.push(
              `car ${car.id}: ${error?.message || error}`,
            );
          }
          await sleep(300);
        }

        const researchResult = await tryUpgradeCarResearch(
          client,
          memberEntry,
          memberEntry.researchLevel,
        );
        memberEntry.researchUpgraded = researchResult.upgraded;
        memberEntry.researchLevel = researchResult.level;
        if (memberEntry.researchUpgraded > 0) {
          memberEntry.researchRewardClaimed = await tryClaimCarResearchReward(
            client,
            memberEntry,
          );
        }
      });

      updateMemberClaimAt(member.roleId, nowIso);
    } catch (error) {
      memberEntry.errors.push(String(error?.message || error));
    }

    detail.push(memberEntry);
    await sleep(800);
  }

  const failedMembers = detail.filter((item) => item.errors.length > 0).length;
  const summary = {
    totalMembers: members.length,
    failedMembers,
    claimedCars,
    detail,
  };
  createRunLog(
    runType,
    failedMembers > 0 ? "partial" : "success",
    `claim run finished: ${claimedCars} cars claimed, ${failedMembers} member(s) failed`,
    summary,
  );
  return summary;
};
