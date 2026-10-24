import Database from "better-sqlite3";
import { config } from "../config/index.js";
import { ensureDir } from "./fileSystem.js";
import { decodeUploadFilename } from "./filenameEncoding.js";

ensureDir(config.clubCampDataDir);
ensureDir(config.clubCampUploadDir);
ensureDir(config.clubCampMasterBinDir);

const campDb = new Database(config.clubCampDatabaseFile);

campDb.pragma("journal_mode = WAL");
campDb.pragma("busy_timeout = 5000");

campDb
  .prepare(
    `
  CREATE TABLE IF NOT EXISTS club_camp_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL DEFAULT 0,
    camp_time TEXT NOT NULL DEFAULT '12:00',
    max_daily_attacks INTEGER NOT NULL DEFAULT 10,
    attack_delay_ms INTEGER NOT NULL DEFAULT 800,
    max_data_refresh_retries INTEGER NOT NULL DEFAULT 3,
    target_strategy TEXT NOT NULL DEFAULT 'hell_first',
    attack_pet INTEGER NOT NULL DEFAULT 0,
    claim_tasks INTEGER NOT NULL DEFAULT 1,
    formation INTEGER NOT NULL DEFAULT 1,
    master_bin_path TEXT,
    master_bin_name TEXT,
    updated_at TEXT NOT NULL
  )
`,
  )
  .run();

campDb.prepare(`
  CREATE TABLE IF NOT EXISTS club_camp_revive_pill_daily_stats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    stat_date TEXT NOT NULL,
    role_id TEXT NOT NULL,
    name TEXT NOT NULL,
    revive_pill_count INTEGER NOT NULL DEFAULT 0,
    sampled_at TEXT NOT NULL,
    run_type TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(stat_date, role_id)
  )
`).run();

campDb
  .prepare(
    `
  INSERT OR IGNORE INTO club_camp_config
    (id, enabled, camp_time, max_daily_attacks, attack_delay_ms, target_strategy, attack_pet, claim_tasks, formation, updated_at)
  VALUES (1, 0, '12:00', 10, 800, 'hell_first', 0, 1, 1, ?)
`,
  )
  .run(new Date().toISOString());

const campConfigColumns = campDb.prepare("PRAGMA table_info('club_camp_config')").all();
if (!campConfigColumns.some((column) => column.name === "max_data_refresh_retries")) {
  campDb.prepare("ALTER TABLE club_camp_config ADD COLUMN max_data_refresh_retries INTEGER NOT NULL DEFAULT 3").run();
}
if (!campConfigColumns.some((column) => column.name === "master_bin_path")) {
  campDb.prepare("ALTER TABLE club_camp_config ADD COLUMN master_bin_path TEXT").run();
}
if (!campConfigColumns.some((column) => column.name === "master_bin_name")) {
  campDb.prepare("ALTER TABLE club_camp_config ADD COLUMN master_bin_name TEXT").run();
}

campDb
  .prepare(
    `
  CREATE TABLE IF NOT EXISTS club_camp_club_info (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    club_id TEXT,
    club_name TEXT,
    club_avatar TEXT,
    leader_role_id TEXT,
    leader_name TEXT,
    raw_snapshot TEXT,
    updated_at TEXT NOT NULL
  )
`,
  )
  .run();

campDb
  .prepare(
    `
  INSERT OR IGNORE INTO club_camp_club_info (id, updated_at)
  VALUES (1, ?)
`,
  )
  .run(new Date().toISOString());

campDb
  .prepare(
    `
  CREATE TABLE IF NOT EXISTS club_camp_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    role_id TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    avatar TEXT,
    power INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0,
    bound_bin_path TEXT,
    bound_bin_name TEXT,
    bound_at TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    camp_enabled INTEGER NOT NULL DEFAULT 1,
    camp_strategy TEXT NOT NULL DEFAULT 'hell_first',
    camp_formation INTEGER NOT NULL DEFAULT 1,
    camp_role_type TEXT NOT NULL DEFAULT 'normal',
    camp_forbidden_lineups TEXT NOT NULL DEFAULT '[]',
    last_camp_at TEXT,
    last_camp_status TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )
`,
  )
  .run();

const campMemberColumns = campDb.prepare("PRAGMA table_info('club_camp_members')").all();
if (!campMemberColumns.some((column) => column.name === "camp_forbidden_lineups")) {
  if (campMemberColumns.some((column) => column.name === "camp_preferred_lineups")) {
    // Existing selections now identify lineups the player must avoid.
    campDb.prepare("ALTER TABLE club_camp_members RENAME COLUMN camp_preferred_lineups TO camp_forbidden_lineups").run();
  } else {
    campDb.prepare("ALTER TABLE club_camp_members ADD COLUMN camp_forbidden_lineups TEXT NOT NULL DEFAULT '[]'").run();
  }
}

// Convert the former "follow default" setting to the actual member formation.
// Keep explicit member selections unchanged; the global value is only used here.
campDb.prepare(`
  UPDATE club_camp_members
  SET camp_formation = (
    SELECT CASE WHEN formation BETWEEN 1 AND 6 THEN formation ELSE 1 END
    FROM club_camp_config WHERE id=1
  )
  WHERE camp_formation=0
`).run();

campDb
  .prepare(
    `
  CREATE TABLE IF NOT EXISTS club_camp_run_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_type TEXT NOT NULL,
    status TEXT NOT NULL,
    message TEXT NOT NULL,
    detail TEXT,
    created_at TEXT NOT NULL
  )
`,
  )
  .run();

// Repair names saved before multipart filename decoding was added.
// Keep file paths unchanged so existing BIN references remain valid.
campDb.transaction(() => {
  const row = campDb.prepare("SELECT master_bin_name FROM club_camp_config WHERE id=1").get();
  const decoded = decodeUploadFilename(row?.master_bin_name);
  if (decoded !== (row?.master_bin_name || "")) {
    campDb.prepare("UPDATE club_camp_config SET master_bin_name=? WHERE id=1").run(decoded);
  }
  const update = campDb.prepare("UPDATE club_camp_members SET bound_bin_name=? WHERE id=?");
  for (const member of campDb.prepare("SELECT id, bound_bin_name FROM club_camp_members WHERE bound_bin_name IS NOT NULL").all()) {
    const name = decodeUploadFilename(member.bound_bin_name);
    if (name !== member.bound_bin_name) update.run(name, member.id);
  }
})();

export default campDb;
