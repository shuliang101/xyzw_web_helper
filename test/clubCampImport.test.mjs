// Run with: node --experimental-vm-modules test/clubCampImport.test.mjs
// Uses isolated databases and mocked game clients; never logs into real accounts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import Database from 'better-sqlite3';
import { decodeUploadFilename } from '../server/utils/filenameEncoding.js';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import { transformBinToToken } from '../server/utils/gameWebSocket.js';
import { LINEUP_RULES, getLineupType } from '../server/shared/lineupRules.js';
import * as campSchedule from '../server/shared/campSchedule.js';
import { getLineupType as frontendLineupType } from '../src/utils/HeroList.js';

assert.equal(frontendLineupType, getLineupType);
for (const rule of LINEUP_RULES) {
  assert.equal(getLineupType(rule.required.map(heroId => ({ heroId }))), rule.name);
}

const unicodeFilename = '1285服_隐月♉赎良.bin';
const garbledFilename = Buffer.from(unicodeFilename, 'utf8').toString('latin1');
assert.equal(decodeUploadFilename(garbledFilename), unicodeFilename);
for (const name of [unicodeFilename, 'plain.bin', 'café.bin', '♉.bin']) {
  assert.equal(decodeUploadFilename(name), name);
}
console.log('PASS: filename decoding repairs Latin-1 mojibake and preserves Unicode');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'club-camp-import-'));
const config = {
  clubCampDataDir: root,
  clubCampUploadDir: path.join(root, 'uploads'),
  clubCampMasterBinDir: path.join(root, 'master-bin'),
  clubCampDatabaseFile: path.join(root, 'camp.db'),
  uploadDir: path.join(root, 'bin'),
};
fs.mkdirSync(config.uploadDir, { recursive: true });
const context = vm.createContext({ console, setTimeout, clearTimeout });
const synthetic = (exports) => new vm.SyntheticModule(Object.keys(exports), function () {
  for (const [key, value] of Object.entries(exports)) this.setExport(key, value);
}, { context });
const shared = {
  fs: synthetic({ default: fs }),
  path: synthetic({ default: path }),
  '../config/index.js': synthetic({ config }),
  './fileSystem.js': synthetic({ ensureDir: (dir) => fs.mkdirSync(dir, { recursive: true }) }),
  'better-sqlite3': synthetic({ default: Database }),
  './filenameEncoding.js': synthetic({ decodeUploadFilename }),
  '../utils/filenameEncoding.js': synthetic({ decodeUploadFilename }),
  '../shared/lineupRules.js': synthetic({ LINEUP_RULES, getLineupType }),
  '../shared/campSchedule.js': synthetic(campSchedule),
};
const dbModule = new vm.SourceTextModule(fs.readFileSync('server/utils/clubCampDb.js', 'utf8'), { context });
await dbModule.link((specifier) => shared[specifier]);
await dbModule.evaluate();
let campDb = dbModule.namespace.default;
assert.equal(campDb.prepare('SELECT max_data_refresh_retries value FROM club_camp_config WHERE id=1').get().value, 3);
campDb.exec('ALTER TABLE club_camp_config DROP COLUMN max_data_refresh_retries');
campDb.prepare('UPDATE club_camp_config SET master_bin_name=? WHERE id=1').run(garbledFilename);
campDb.prepare('INSERT INTO club_camp_members (role_id,name,bound_bin_name,created_at,updated_at) VALUES (?,?,?,?,?)').run('1', 'Member 1', garbledFilename, '', '');
campDb.prepare('UPDATE club_camp_members SET camp_formation=1 WHERE role_id=?').run('1');
campDb.prepare('INSERT INTO club_camp_members (role_id,name,camp_formation,created_at,updated_at) VALUES (?,?,?,?,?)').run('30', 'Member 30', 0, '', '');
campDb.prepare('UPDATE club_camp_config SET formation=2 WHERE id=1').run();
campDb.exec('ALTER TABLE club_camp_members DROP COLUMN camp_forbidden_lineups');
campDb.exec("ALTER TABLE club_camp_members ADD COLUMN camp_preferred_lineups TEXT NOT NULL DEFAULT '[]'");
campDb.prepare('UPDATE club_camp_members SET camp_preferred_lineups=? WHERE role_id=?').run(JSON.stringify(['毒爆']), '30');
campDb.close();
const migratedDbModule = new vm.SourceTextModule(fs.readFileSync('server/utils/clubCampDb.js', 'utf8'), { context });
await migratedDbModule.link((specifier) => shared[specifier]);
await migratedDbModule.evaluate();
campDb = migratedDbModule.namespace.default;
assert.equal(campDb.prepare('SELECT max_data_refresh_retries value FROM club_camp_config WHERE id=1').get().value, 3, 'Old databases receive the default retry limit');
assert.equal(campDb.prepare('SELECT master_bin_name FROM club_camp_config WHERE id=1').get().master_bin_name, unicodeFilename);
assert.equal(campDb.prepare('SELECT bound_bin_name FROM club_camp_members WHERE role_id=?').get('1').bound_bin_name, unicodeFilename);
assert.equal(campDb.prepare('SELECT camp_forbidden_lineups FROM club_camp_members WHERE role_id=?').get('1').camp_forbidden_lineups, '[]');
assert.deepEqual(JSON.parse(campDb.prepare('SELECT camp_forbidden_lineups FROM club_camp_members WHERE role_id=?').get('30').camp_forbidden_lineups), ['毒爆']);
assert.ok(!campDb.prepare("PRAGMA table_info('club_camp_members')").all().some(column => column.name === 'camp_preferred_lineups'));
assert.equal(campDb.prepare('SELECT camp_formation FROM club_camp_members WHERE role_id=?').get('1').camp_formation, 1);
assert.equal(campDb.prepare('SELECT camp_formation FROM club_camp_members WHERE role_id=?').get('30').camp_formation, 2);
console.log('PASS: startup migration repairs previously saved master and member names');
const accountDb = new Database(':memory:');
accountDb.exec('CREATE TABLE bins (id INTEGER PRIMARY KEY, role_id TEXT, file_path TEXT, original_name TEXT, stored_name TEXT, created_at TEXT)');
accountDb.exec(`CREATE TABLE club_car_revive_pill_daily_stats (
  stat_date TEXT, role_id TEXT, name TEXT, revive_pill_count INTEGER, sampled_at TEXT,
  run_type TEXT, plan_id INTEGER, created_at TEXT, updated_at TEXT,
  UNIQUE(stat_date, role_id)
)`);
// Exercise the production writer against the same database used by the statistics page.
const carSource = fs.readFileSync('server/services/clubCarService.js', 'utf8');
const pillWriter = new vm.SourceTextModule(`
  import db from '../utils/db.js';
  const REVIVE_PILL_ITEM_ID = 1017;
  const parseDateSafe = value => { const date = new Date(value); return Number.isNaN(date.getTime()) ? null : date; };
  ${carSource.slice(carSource.indexOf('const readItemCount ='), carSource.indexOf('const readCarResearchLevel ='))}
`, { context });
await pillWriter.link(() => synthetic({ default: accountDb }));
await pillWriter.evaluate();
const logins = [];
let failAuth = false;
let failConnect = false;
let disconnects = 0;
let defenders = {};
let opponentMapOverride = null;
const shanghaiMatchDay = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return new Date(`${values.year}-${values.month}-${values.day}T00:00:00Z`).getUTCDay();
};
let dailyStats = { attackCnt: 0, aSuccessCnt: 0 };
let battleWins = true;
let refreshedWins = null;
let wrappedResponses = false;
let staleStats = false;
const authFailures = new Set();
const connectFailures = new Set();
let afterLogin = null;
let playerDailyStats = new Map();
let battleResolver = null;
let markDefeatedOnWin = false;
let presetTeams = { '1': { teamInfo: { '1': { heroId: 100 } } } };
let targetTeamResponses = new Map();
const targetTeamRequests = [];
const targetTeamFailures = new Set();
let beforeTargetTeam = null;
const attacks = [];
const attackRequests = [];
const campInfoRequests = [];
let beforeAttack = null;
let roleStatistics = { statistics: { 'last:login:time': 1793066400 } };
let afterFormationSwitch = null;
let ignoreFormationSwitch = false;
const petAttacks = [];
let failSeedSync = false;
const sessionCommands = [];
const seedFor = (timestamp) => {
  const mixed = (Number(timestamp) | 0) ^ 2118920861;
  return ((((mixed << 16) | (mixed >>> 16)) >>> 0) ^ 797788954 ^ 1513922175) >>> 0;
};
const members = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [String(i + 1), { roleId: i + 1, name: `Member ${i + 1}` }]));
class Client {
  constructor(url) { this.url = url; }
  async connect() { if (failConnect || connectFailures.has(this.url)) throw new Error('mock connection timeout'); }
  async sendWithPromise(command, params = {}) {
    assert.equal(this.commandPending, undefined, 'Only one game command may be in flight per camp connection');
    this.commandPending = command;
    try {
      await new Promise(resolve => setImmediate(resolve));
      return await this.executeCommand(command, params);
    } finally {
      this.commandPending = undefined;
    }
  }
  async executeCommand(command, params = {}) {
    const previousCommand = this.lastCommand;
    this.lastCommand = command;
    sessionCommands.push({ client: this, command, params });
    if (command === 'legion_getinfo') return { info: { id: 123, name: 'Test club', members } };
    if (command === 'role_getroleinfo') {
      this.roleLoaded = true;
      const result = { role: { roleId: 2, ...roleStatistics } };
      return wrappedResponses ? { body: result } : result;
    }
    if (command === 'system_custom') {
      assert.equal(this.roleLoaded, true, 'Load the role before synchronizing the session seed');
      assert.equal(params.key, 'randomSeed');
      assert.equal(params.value, seedFor(1793066400));
      if (failSeedSync) throw new Error('[200020] mock seed rejected');
      // Yield once so sending business commands before awaiting seed sync is caught.
      await new Promise(resolve => setImmediate(resolve));
      this.seedSynced = true;
      return {};
    }
    if (command === 'fight_startlevel') {
      assert.equal(this.seedSynced, true, 'Initialize battles after synchronizing the session seed');
      this.battleInitialized = true;
      return { battleData: { version: 'mock-version' } };
    }
    if (command.startsWith('club_') || command.startsWith('presetteam_')) {
      assert.equal(this.seedSynced, true, '[200020] business commands require completed session initialization');
      assert.equal(this.battleInitialized, true, 'Camp commands require the same battle initialization as batch tasks');
    }
    if (command === 'club_getinfo') {
      campInfoRequests.push(this.url);
      const stats = playerDailyStats.get(this.url) || dailyStats;
      if (attacks.length && refreshedWins !== null) stats.aSuccessCnt = refreshedWins;
      const now = new Date();
      const dayKey = String(now.getFullYear() % 100).padStart(2, '0') + String(now.getMonth() + 1).padStart(2, '0') + String(now.getDate()).padStart(2, '0');
      const info = {
        club: { oppoMap: opponentMapOverride || { [shanghaiMatchDay()]: { defenders: structuredClone(defenders) } } },
        siege: { attackMap: { [dayKey]: { ...(staleStats ? {attackCnt: 0, aSuccessCnt: 0} : stats) } } },
      };
      return wrappedResponses ? { body: info } : info;
    }
    if (command === 'presetteam_getinfo') {
      return { presetTeamInfo: { useTeamId: this.activeFormation ?? 1, presetTeamInfo: presetTeams } };
    }
    if (command === 'presetteam_saveteam') {
      if (!ignoreFormationSwitch) this.activeFormation = params.teamId;
      afterFormationSwitch?.();
      return {};
    }
    if (command === 'club_attackmonster') {
      petAttacks.push(params);
      return { body: { battleData: { result: { accept: { ext: { curHP: 0 } } } } } };
    }
    if (command === 'club_gettargetteam' || command === 'role_gettargetteam') {
      targetTeamRequests.push({ command, targetId: params.targetId });
      beforeTargetTeam?.(this.url, params);
      if (command === 'club_gettargetteam' && targetTeamFailures.has(params.targetId)) throw new Error('mock team unavailable');
      this.lastTeamTarget = params.targetId;
      return targetTeamResponses.get(params.targetId) || {};
    }
    if (command === 'club_attack') {
      assert.equal(previousCommand, 'club_gettargetteam', 'Every attack must immediately follow a fresh camp target query, even after scans, refreshes or repeated attacks');
      assert.equal(this.lastTeamTarget, params.targetId, 'The queried target must match the attacked target');
      attackRequests.push({ ...params, playerBin: this.url });
      beforeAttack?.(this.url, params);
      const stats = playerDailyStats.get(this.url) || dailyStats;
      const won = battleResolver ? battleResolver(this.url, params) : battleWins;
      attacks.push({ ...params, playerBin: this.url });
      defenders[params.nodeId].challengeCnt += 1;
      if (won && markDefeatedOnWin) defenders[params.nodeId].defeated = true;
      stats.attackCnt += 1;
      if (won) stats.aSuccessCnt += 1;
      const result = { battleData: { result: { accept: { ext: { curHP: won ? 0 : 100 } } } } };
      return wrappedResponses ? { body: result } : result;
    }
    throw new Error(`Unexpected game command: ${command}`);
  }
  disconnect() { disconnects += 1; }
}
const service = new vm.SourceTextModule(fs.readFileSync('server/services/clubCampService.js', 'utf8'), { context });
await service.link((specifier) => {
  if (specifier === './clubCarService.js') return pillWriter;
  if (specifier === '../utils/clubCampDb.js') return synthetic({ default: campDb });
  if (specifier === '../utils/db.js') return synthetic({ default: accountDb });
  if (specifier === '../utils/gameWebSocket.js') return synthetic({
    GameWebSocketClient: Client,
    buildGameWsUrl: token => token,
    transformBinToToken: async (filename, options) => {
      assert.equal(options.timeoutMs, 15000);
      logins.push(filename);
      if (failAuth || authFailures.has(filename)) throw new Error('mock invalid BIN');
      afterLogin?.();
      return filename;
    },
  });
  return shared[specifier];
});
await service.evaluate();
const { uploadClubCampMasterBin, syncClubCampMembers, getClubCampConfig, updateClubCampConfig, updateClubCampMember, runClubCamp, setClubCampMembersEnabled, getClubCampLogs } = service.namespace;
assert.equal(getClubCampConfig().maxDataRefreshRetries, 3);
for (const value of [0, 1, 7, 20]) {
  assert.equal(updateClubCampConfig({ maxDataRefreshRetries: value }).maxDataRefreshRetries, value);
  assert.equal(getClubCampConfig().maxDataRefreshRetries, value);
}
for (const value of [-1, 21, 1.5, null, '3', true, NaN, Infinity]) {
  assert.throws(() => updateClubCampConfig({ maxDataRefreshRetries: value }), (error) => error.status === 400);
  assert.equal(getClubCampConfig().maxDataRefreshRetries, 20);
}
updateClubCampConfig({ maxDataRefreshRetries: 7 });
assert.equal(updateClubCampConfig({ enabled: false }).maxDataRefreshRetries, 7, 'Unrelated config updates preserve the retry limit');
const reloadedDbModule = new vm.SourceTextModule(fs.readFileSync('server/utils/clubCampDb.js', 'utf8'), { context });
await reloadedDbModule.link((specifier) => shared[specifier]);
await reloadedDbModule.evaluate();
try {
  assert.equal(reloadedDbModule.namespace.default.prepare('SELECT max_data_refresh_retries value FROM club_camp_config WHERE id=1').get().value, 7, 'Startup preserves the saved retry limit');
} finally {
  reloadedDbModule.namespace.default.close();
}
updateClubCampConfig({ maxDataRefreshRetries: 3 });
console.log('PASS: retry configuration validates integers 0-20, defaults on old databases, persists through startup, and survives unrelated updates');
const insert = accountDb.prepare('INSERT INTO bins VALUES (?, ?, ?, ?, ?, ?)');
for (const [id, roleId] of [[1, '1'], [2, '999']]) {
  const filename = path.join(config.uploadDir, `${id}.bin`);
  fs.writeFileSync(filename, 'mock BIN');
  insert.run(id, roleId, filename, `${id}.bin`, `${id}.bin`, new Date().toISOString());
}
const upload = (name) => {
  const filename = path.join(config.clubCampUploadDir, name);
  fs.writeFileSync(filename, 'mock upload');
  return { path: filename, originalname: name };
};
try {
  const result = await uploadClubCampMasterBin(upload('first.bin'));
  assert.equal(result.memberTotal, 30);
  assert.equal(logins.length, 1, 'Known BINs must not be logged into for 29 unmatched members');
  assert.equal(campDb.prepare('SELECT bound_bin_path FROM club_camp_members WHERE role_id=?').get('1').bound_bin_path, path.join(config.uploadDir, '1.bin'));
  console.log('PASS: 30 members + 2 known BINs require only the master login');

  const { getDueClubCampMembers } = service.namespace;
  const originalConfig = getClubCampConfig();
  updateClubCampConfig({ enabled: true, campTime: '10:00' });
  for (const invalidTime of ['09:59', '22:00', 'not-a-time']) {
    assert.throws(() => updateClubCampConfig({ campTime: invalidTime }), /开放时段/);
  }
  assert.throws(() => updateClubCampConfig({ campTime: '22:00' }), (error) => error.status === 400);
  for (const [day, expected] of [[23, 0], [24, 1], [25, 1], [26, 1], [27, 0], [28, 0], [29, 0]]) {
    assert.equal(getDueClubCampMembers(new Date(`2026-11-${day}T02:00:00Z`)).length, expected);
  }
  assert.equal(getDueClubCampMembers(new Date('2026-11-24T01:59:00Z')).length, 0, 'Do not run before 10:00 Shanghai time');
  assert.equal(getDueClubCampMembers(new Date('2026-11-24T13:59:00Z')).length, 0, 'Only run at the configured time');
  updateClubCampConfig({ campTime: '21:59' });
  assert.equal(getDueClubCampMembers(new Date('2026-11-24T13:59:00Z')).length, 1, '21:59 Shanghai time is the last valid execution minute');
  assert.equal(getDueClubCampMembers(new Date('2026-11-24T14:00:00Z')).length, 0, '22:00 Shanghai time is closed');
  assert.equal(getDueClubCampMembers(new Date('2026-11-26T13:59:00Z')).length, 1, 'Thursday remains open through 21:59 Shanghai time');
  assert.equal(getDueClubCampMembers(new Date('2026-11-26T14:00:00Z')).length, 0, 'Thursday closes at 22:00 Shanghai time');
  updateClubCampConfig(originalConfig);
  console.log('PASS: automatic camp runs only Tuesday through Thursday in Shanghai time');

  const encodedUpload = upload('encoded.bin');
  encodedUpload.originalname = garbledFilename;
  const encodedResult = await uploadClubCampMasterBin(encodedUpload);
  assert.equal(encodedResult.config.masterBinName, unicodeFilename);
  const stored = campDb.prepare('SELECT master_bin_name,master_bin_path FROM club_camp_config WHERE id=1').get();
  assert.equal(stored.master_bin_name, unicodeFilename);
  assert.ok(stored.master_bin_path.endsWith(unicodeFilename));
  assert.equal(fs.existsSync(stored.master_bin_path), true);
  console.log('PASS: new multipart upload stores the correct Unicode name and file path');

  const unknownPath = path.join(config.uploadDir, 'unknown.bin');
  fs.writeFileSync(unknownPath, 'mock unknown BIN');
  insert.run(3, null, unknownPath, 'unknown.bin', 'unknown.bin', new Date().toISOString());
  logins.length = 0;
  await syncClubCampMembers();
  assert.equal(logins.length, 2, 'Only master and one unknown BIN should log in');
  assert.equal(accountDb.prepare('SELECT role_id FROM bins WHERE id=3').get().role_id, '2');
  assert.equal(campDb.prepare('SELECT bound_bin_path FROM club_camp_members WHERE role_id=?').get('2').bound_bin_path, unknownPath);
  logins.length = 0;
  await syncClubCampMembers();
  assert.equal(logins.length, 1, 'Cached identity must prevent another BIN login');
  console.log('PASS: unknown BIN is identified once, bound, and cached');

  const previous = campDb.prepare('SELECT * FROM club_camp_config WHERE id=1').get();
  failAuth = true;
  await assert.rejects(uploadClubCampMasterBin(upload('invalid.bin')), /mock invalid BIN/);
  assert.equal(campDb.prepare('SELECT master_bin_path FROM club_camp_config WHERE id=1').get().master_bin_path, previous.master_bin_path);
  assert.equal(fs.existsSync(previous.master_bin_path), true);
  assert.equal(fs.readdirSync(config.clubCampMasterBinDir).length, 1);
  assert.equal(campDb.prepare('SELECT count(*) n FROM club_camp_members WHERE is_active=1').get().n, 30);
  console.log('PASS: invalid replacement preserves the previous BIN, config, and members');

  failAuth = false;
  failConnect = true;
  const before = disconnects;
  await assert.rejects(uploadClubCampMasterBin(upload('timeout.bin')), /mock connection timeout/);
  assert.equal(disconnects, before + 1);
  assert.equal(fs.readdirSync(config.clubCampMasterBinDir).length, 1);
  console.log('PASS: connection failure disconnects the client and removes the failed upload');

  failConnect = false;
  const memberId = campDb.prepare('SELECT id FROM club_camp_members WHERE role_id=?').get('1').id;
  updateClubCampConfig({ maxDailyAttacks: 10, attackDelayMs: 300, claimTasks: false, attackPet: false, targetStrategy: 'hell_first' });
  const checkTargets = async (roleType, counts, expectedCounts) => {
    dailyStats = { attackCnt: 0, aSuccessCnt: 0 };
    updateClubCampMember(memberId, { campRoleType: roleType, campStrategy: 'hell_first' });
    defenders = Object.fromEntries(counts.map((challengeCnt, index) => [index + 1, { roleId: index + 100, name: 'Defender', challengeCnt, defeated: false }]));
    defenders[99] = { roleId: 999, challengeCnt: roleType === 'main' ? 4 : 0, defeated: true };
    attacks.length = 0;
    const result = await runClubCamp({ roleIds: ['1'] });
    assert.equal(result.failedMembers, 0);
    assert.deepEqual(attacks.map((attack) => attack.challengeCnt), expectedCounts);
    assert.equal(campDb.prepare('SELECT camp_role_type FROM club_camp_members WHERE id=?').get(memberId).camp_role_type, roleType);
  };
  await checkTargets('normal', [3, 4, 5], [3]);
  await checkTargets('normal', [0], [0, 1, 2, 3]);
  await checkTargets('normal', [4, 5], []);
  const commanderCounts = Array(30).fill(5);
  for (const node of [3, 8, 13, 18, 23, 28]) commanderCounts[node - 1] = 3;
  await checkTargets('normal', commanderCounts, [3, 3, 3]);
  assert.deepEqual(attacks.map(attack => attack.nodeId), [8, 18, 28]);
  await checkTargets('normal', [5, 5, 2], [2]);
  await checkTargets('main', [5, 5, 4], [4]);
  await checkTargets('main', [0, 3, 4, 5], [4]);
  await checkTargets('main', [0, 3, 5], []);
  await syncClubCampMembers();
  assert.equal(campDb.prepare('SELECT camp_role_type FROM club_camp_members WHERE id=?').get(memberId).camp_role_type, 'main');
  assert.equal(campDb.prepare('SELECT claim_tasks FROM club_camp_config WHERE id=1').get().claim_tasks, 0);
  console.log('PASS: normal users only attack normal/hard; main users only attack hell; depleted/defeated targets are skipped');

  updateClubCampMember(memberId, { campRoleType: 'normal' });
  const checkWinLimit = async ({ priorAttacks = 0, priorWins = 0, win = true, expectedAttacks, expectedTodayWins, wrap = false, freshWins = null, stale = false }) => {
    dailyStats = { attackCnt: priorAttacks, aSuccessCnt: priorWins };
    battleWins = win;
    refreshedWins = freshWins;
    wrappedResponses = wrap;
    staleStats = stale;
    defenders = Object.fromEntries(Array.from({ length: 12 }, (_, index) => [index + 1, { roleId: index + 100, name: 'Defender', challengeCnt: 3 }]));
    attacks.length = 0;
    const result = await runClubCamp({ roleIds: ['1'] });
    assert.equal(result.failedMembers, 0);
    assert.equal(attacks.length, expectedAttacks);
    const detail = result.detail[0];
    assert.equal(detail.todayWins, expectedTodayWins);
    assert.equal(detail.wins, win ? expectedAttacks : 0);
    assert.equal(detail.maxDailyWins, 5);
    if (expectedTodayWins >= 5) assert.equal(detail.skippedReason, 'daily win limit reached');
    return detail;
  };
  await checkWinLimit({ expectedAttacks: 5, expectedTodayWins: 5 });
  await checkWinLimit({ priorAttacks: 6, priorWins: 4, expectedAttacks: 1, expectedTodayWins: 5, wrap: true });
  await checkWinLimit({ priorAttacks: 7, priorWins: 5, expectedAttacks: 0, expectedTodayWins: 5 });
  const lost = await checkWinLimit({ priorAttacks: 8, priorWins: 4, win: false, expectedAttacks: 2, expectedTodayWins: 4 });
  assert.equal(lost.losses, 2);
  assert.equal(lost.skippedReason, 'daily attack limit reached');
  await checkWinLimit({ priorAttacks: 9, priorWins: 2, expectedAttacks: 1, expectedTodayWins: 3 });
  await checkWinLimit({ win: false, freshWins: 5, expectedAttacks: 1, expectedTodayWins: 5 });
  await checkWinLimit({ stale: true, expectedAttacks: 5, expectedTodayWins: 5 });
  console.log('PASS: 5-win limit includes prior/manual wins, refreshes game counters, preserves confirmed wins, and counts losses only toward the attack limit');

  assert.throws(() => setClubCampMembersEnabled('false'), /must be a boolean/);
  campDb.prepare('UPDATE club_camp_members SET is_active=0 WHERE role_id=?').run('30');
  const disabled = setClubCampMembersEnabled(false);
  assert.equal(disabled.length, 29);
  assert.ok(disabled.every(member => !member.campEnabled));
  assert.equal(campDb.prepare('SELECT camp_enabled FROM club_camp_members WHERE role_id=?').get('30').camp_enabled, 1);
  const beforeDisabledRun = campDb.prepare('SELECT last_camp_at FROM club_camp_members WHERE role_id=?').get('1').last_camp_at;
  logins.length = 0;
  await runClubCamp({ roleIds: ['1', '2'] });
  assert.equal(logins.length, 0);
  assert.equal(campDb.prepare('SELECT last_camp_at FROM club_camp_members WHERE role_id=?').get('1').last_camp_at, beforeDisabledRun);
  assert.ok(setClubCampMembersEnabled(true).every(member => member.campEnabled));
  assert.equal(campDb.prepare('SELECT claim_tasks FROM club_camp_config WHERE id=1').get().claim_tasks, 0);
  console.log('PASS: bulk enable/disable persists active members only; disabled players never log in');

  // Player 1 fails, but player 2 must still log in and finish.
  dailyStats = { attackCnt: 7, aSuccessCnt: 5 };
  staleStats = false;
  refreshedWins = null;
  wrappedResponses = false;
  const firstBin = path.join(config.uploadDir, '1.bin');
  for (const failures of [authFailures, connectFailures]) {
    failures.add(firstBin);
    logins.length = 0;
    const result = await runClubCamp({ roleIds: ['1', '2'] });
    assert.equal(result.skippedMembers, 1);
    assert.equal(result.detail[0].skippedReason, 'bin login failed');
    assert.equal(result.detail[1].roleId, '2');
    assert.equal(result.detail[1].errors.length, 0);
    const summaryLog = getClubCampLogs(1)[0];
    assert.ok(summaryLog.message.includes(`执行异常 1 人（${result.detail[0].name}）`));
    assert.ok(!summaryLog.message.includes(result.detail[1].name));
    assert.equal(campDb.prepare('SELECT last_camp_status FROM club_camp_members WHERE role_id=?').get('1').last_camp_status, 'skipped');
    assert.equal(logins.length, 2);
    failures.clear();
  }
  afterLogin = () => setClubCampMembersEnabled(false);
  logins.length = 0;
  await runClubCamp({ roleIds: ['1', '2'] });
  afterLogin = null;
  assert.equal(logins.length, 1, 'Bulk disabling must stop players still waiting in the queue');
  console.log('PASS: auth and connection failures skip to the next player; bulk disable affects queued players');

  // Verify a stalled login is aborted without contacting the game server.
  const originalRequest = https.request;
  let aborted = false;
  https.request = (options) => {
    const req = new EventEmitter();
    req.write = () => {};
    req.end = () => {};
    options.signal.addEventListener('abort', () => {
      aborted = true;
      const error = new Error('Aborted');
      error.name = 'AbortError';
      req.emit('error', error);
    }, { once: true });
    return req;
  };
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    await assert.rejects(transformBinToToken(firstBin, { timeoutMs: 20 }), /BIN 登录超时/);
    assert.equal(aborted, true);
  } finally {
    clearTimeout(keepAlive);
    https.request = originalRequest;
  }
  console.log('PASS: stalled BIN login aborts at the configured timeout');

  setClubCampMembersEnabled(true);
  const currentConfig = updateClubCampConfig({ formation: 6, maxDailyAttacks: 1 });
  assert.equal('formation' in currentConfig, false);
  presetTeams = {
    '1': { teamInfo: { '1': { heroId: 100 } } },
    '2': { teamInfo: { '1': { heroId: 200 } } },
    '3': { teamInfo: { '1': { heroId: 300 } } },
  };
  const setupBattle = () => {
    dailyStats = { attackCnt: 0, aSuccessCnt: 0 };
    attacks.length = 0;
    targetTeamRequests.length = 0;
    beforeTargetTeam = null;
    refreshedWins = null;
    staleStats = false;
    battleWins = true;
    wrappedResponses = false;
    defenders = { '1': { roleId: 101, name: 'Target', challengeCnt: 0 } };
  };
  for (const [selected, expectedHero] of [[1, 100], [3, 300]]) {
    setupBattle();
    updateClubCampMember(memberId, { campFormation: selected, campRoleType: 'normal' });
    const result = await runClubCamp({ roleIds: ['1'] });
    assert.equal(result.failedMembers, 0);
    assert.equal(attacks[0].teamSetParams.battleTeam['1'], expectedHero);
  }
  setupBattle();
  updateClubCampMember(memberId, { campFormation: 4 });
  const missingFormation = await runClubCamp({ roleIds: ['1'] });
  assert.equal(missingFormation.failedMembers, 1);
  assert.equal(attacks.length, 0, 'An empty selected formation must never fall back to formation 1');
  assert.throws(() => updateClubCampMember(memberId, { campFormation: 0 }), /1～6/);
  console.log('PASS: members use their own formation; legacy defaults migrate without changing explicit selections; empty formations do not silently switch');

  const initialRoleStatistics = roleStatistics;
  const initialPreset = presetTeams['3'];
  try {
    updateClubCampMember(memberId, { campFormation: 3 });
    updateClubCampConfig({ attackPet: true });
    setupBattle();
    presetTeams['3'] = { teamInfo: { 1: { heroId: 300, level: 105 } } };
    roleStatistics = {
      ...initialRoleStatistics,
      pet: { petUId: 'old-pet' },
      heroes: { 300: { level: 95 } },
    };
    afterFormationSwitch = () => {
      presetTeams['3'] = { teamInfo: { 1: { heroId: 301, level: 105 } } };
      roleStatistics = { ...initialRoleStatistics, pet: { petUId: 'switched-pet' }, lordWeaponId: 8, heroes: { 301: { level: 105 } } };
    };
    const firstCommand = sessionCommands.length;
    const result = await runClubCamp({ roleIds: ['1'] });
    assert.equal(result.failedMembers, 0);
    assert.equal(result.detail[0].petWin, true);
    const commands = sessionCommands.slice(firstCommand);
    const switchIndex = commands.findIndex(({ command }) => command === 'presetteam_saveteam');
    assert.equal(commands[switchIndex].params.teamId, 3);
    assert.deepEqual(commands.slice(switchIndex + 1, switchIndex + 3).map(({ command }) => command),
      ['presetteam_getinfo', 'role_getroleinfo']);
    assert.equal(attacks[0].teamSetParams.petUId, 'switched-pet');
    assert.equal(attacks[0].teamSetParams.battleTeam['1'], 301);
    assert.equal(attacks[0].teamSetParams.lordWeaponId, 8);
    assert.deepEqual(petAttacks.at(-1).teamSetParams, attacks[0].teamSetParams);
    assert.ok(getClubCampLogs().some(({ detail }) => detail?.heroLevels?.['301'] === 105 && detail.petEquipped));

    setupBattle();
    afterFormationSwitch = null;
    presetTeams['3'].pet = { petUId: 'preset-pet' };
    defenders = {};
    await runClubCamp({ roleIds: ['1'] });
    assert.equal(petAttacks.at(-1).teamSetParams.petUId, 'preset-pet');

    setupBattle();
    ignoreFormationSwitch = true;
    const failed = await runClubCamp({ roleIds: ['1'] });
    assert.equal(failed.failedMembers, 1);
    assert.equal(attacks.length, 0);
  } finally {
    afterFormationSwitch = null;
    ignoreFormationSwitch = false;
    roleStatistics = initialRoleStatistics;
    presetTeams['3'] = initialPreset;
    updateClubCampConfig({ attackPet: false });
  }
  console.log('PASS: camp switches the game preset and uses refreshed formation, level and pet data in both battles');

  const forbidden = updateClubCampMember(memberId, { campFormation: 1, campForbiddenLineups: ['三蜀', '毒爆', '三蜀', 'invalid'] });
  assert.deepEqual(Array.from(forbidden.campForbiddenLineups), ['三蜀', '毒爆']);
  assert.throws(() => updateClubCampMember(memberId, { campForbiddenLineups: '三蜀' }), /数组/);
  await syncClubCampMembers();
  assert.deepEqual(JSON.parse(campDb.prepare('SELECT camp_forbidden_lineups FROM club_camp_members WHERE role_id=?').get('1').camp_forbidden_lineups), ['三蜀', '毒爆']);
  assert.equal(campDb.prepare('SELECT camp_forbidden_lineups FROM club_camp_members WHERE role_id=?').get('2').camp_forbidden_lineups, '[]');
  assert.equal(campDb.prepare('SELECT camp_formation FROM club_camp_members WHERE role_id=?').get('2').camp_formation, 1);
  updateClubCampConfig({ maxDailyAttacks: 2 });
  setupBattle();
  defenders = {
    '11': { roleId: 201, name: 'Other', challengeCnt: 0 },
    '22': { roleId: 202, name: 'Poison', challengeCnt: 3 },
    '33': { roleId: 203, name: 'Shu', challengeCnt: 3 },
    '44': { roleId: 204, name: 'Hell poison', challengeCnt: 4 },
  };
  const teamResponse = ids => ({ roleBattleTeam: { battleTeam: Object.fromEntries(ids.map((heroId, slot) => [slot, { heroId }])) } });
  targetTeamResponses = new Map([
    [201, teamResponse([107, 116])],
    [202, { body: teamResponse([108, 112, 120]) }],
    [203, { teamInfo: { team: { '0': { id: 104 }, '1': { id: 110 }, '2': { id: 118 } } } }],
    [204, teamResponse([108, 112, 120])],
  ]);
  targetTeamFailures.add(203);
  const filtered = await runClubCamp({ roleIds: ['1'] });
  assert.equal(filtered.failedMembers, 0);
  assert.deepEqual(attacks.map(attack => attack.targetId), [201, 201]);
  assert.deepEqual(Array.from(filtered.detail[0].targets, target => target.lineupType), ['吕布', '吕布']);
  assert.equal(targetTeamRequests.filter(req => req.command === 'club_gettargetteam').length, 5, 'Cache the three eligible lineups for filtering and query the chosen target again before each of the two attacks');
  assert.ok(targetTeamRequests.some(req => req.command === 'role_gettargetteam' && req.targetId === 203));
  targetTeamFailures.clear();

  updateClubCampConfig({ maxDailyAttacks: 1 });
  setupBattle();
  defenders = { '22': { roleId: 202, name: 'Forbidden poison', challengeCnt: 0 }, '44': { roleId: 204, name: 'Hell poison', challengeCnt: 4 } };
  const noMatch = await runClubCamp({ roleIds: ['1'] });
  assert.equal(attacks.length, 0, 'Normal players must stop when all targets have forbidden lineups');
  assert.equal(noMatch.noMatchMembers, 1);
  assert.ok(campDb.prepare('SELECT message FROM club_camp_run_logs').all().some(row => row.message.includes('排除禁止阵容')));
  setupBattle();
  defenders = { '11': { roleId: 201, name: 'Normal', challengeCnt: 0 }, '44': { roleId: 204, name: 'Hell poison', challengeCnt: 4 } };
  updateClubCampMember(memberId, { campRoleType: 'main', campForbiddenLineups: ['吕布'] });
  await runClubCamp({ roleIds: ['1'] });
  assert.equal(attacks[0].targetId, 204, 'Main players still stay on hell while applying lineup bans');
  setupBattle();
  defenders = { '44': { roleId: 204, name: 'Forbidden hell poison', challengeCnt: 4 } };
  updateClubCampMember(memberId, { campForbiddenLineups: ['毒爆'] });
  const mainBlocked = await runClubCamp({ roleIds: ['1'] });
  assert.equal(attacks.length, 0, 'Main players must never attack a banned hell lineup');
  assert.equal(mainBlocked.noMatchMembers, 1);
  setupBattle();
  defenders = { '55': { roleId: 205, name: 'Unknown lineup', challengeCnt: 0 } };
  updateClubCampMember(memberId, { campRoleType: 'normal', campForbiddenLineups: ['毒爆'] });
  await runClubCamp({ roleIds: ['1'] });
  assert.equal(attacks.length, 0, 'Unknown lineups cannot bypass bans');
  setupBattle();
  defenders = { '11': { roleId: 201, name: 'First', challengeCnt: 0 }, '22': { roleId: 202, name: 'Second', challengeCnt: 3 } };
  updateClubCampMember(memberId, { campRoleType: 'normal', campForbiddenLineups: [] });
  await runClubCamp({ roleIds: ['1'] });
  assert.equal(targetTeamRequests.length, 1, 'No bans should not scan every target lineup');
  assert.equal(attacks[0].targetId, 201, 'Clearing bans allows previously banned lineups again');
  console.log('PASS: lineup bans migrate and persist per player, exclude selected normal/hell types, reject unknown lineups, and clear correctly');

  {
  const prepareQueue = (players, maxAttacks = 10) => {
    setupBattle();
    beforeAttack = null;
    attackRequests.length = 0;
    campInfoRequests.length = 0;
    logins.length = 0;
    markDefeatedOnWin = true;
    battleResolver = null;
    playerDailyStats = new Map();
    setClubCampMembersEnabled(false);
    updateClubCampConfig({ maxDailyAttacks: maxAttacks });
    for (const [index, player] of players.entries()) {
      const binPath = path.join(config.uploadDir, `${player.id}.bin`);
      if (!fs.existsSync(binPath)) fs.writeFileSync(binPath, 'mock player BIN');
      const row = campDb.prepare('SELECT id FROM club_camp_members WHERE role_id=?').get(String(player.id));
      campDb.prepare('UPDATE club_camp_members SET bound_bin_path=?,power=? WHERE id=?').run(binPath, 1000 - index, row.id);
      updateClubCampMember(row.id, { campEnabled: true, campFormation: 1, campRoleType: player.type, campForbiddenLineups: player.lineups || [] });
      playerDailyStats.set(binPath, { attackCnt: 0, aSuccessCnt: 0 });
    }
    return players.map(player => String(player.id));
  };
  const eventCount = () => campDb.prepare('SELECT max(id) id FROM club_camp_run_logs').get().id || 0;
  const eventsSince = id => campDb.prepare('SELECT * FROM club_camp_run_logs WHERE id>? ORDER BY id').all(id);

  {
    const ids = prepareQueue([{ id: 1, type: 'normal' }], 1);
    const matchDay = shanghaiMatchDay();
    defenders = { '1': { roleId: 201, name: 'Today target', challengeCnt: 0 } };
    opponentMapOverride = {
      [(matchDay + 6) % 7]: { name: 'Previous opponent', defenders: Object.fromEntries(Array.from({ length: 30 }, (_, index) => [index + 1, { roleId: 900 + index, challengeCnt: 0 }])) },
      [matchDay]: { name: 'Today opponent', defenders: structuredClone(defenders) },
      [(matchDay + 1) % 7]: { name: 'Future opponent', defenders: { '1': { roleId: 999, challengeCnt: 0 } } },
    };
    const logStart = eventCount();
    const selected = await runClubCamp({ roleIds: ids });
    assert.equal(selected.attacks, 1);
    assert.equal(attacks[0].targetId, 201);
    assert.ok(targetTeamRequests.every(item => item.targetId === 201), 'Never query other match days');
    const selection = eventsSince(logStart).map(row => JSON.parse(row.detail || '{}')).find(detail => detail.stage === 'select');
    assert.equal(selection.eligibleTargets, 1, 'Count only today instead of pooling all opponents');

    prepareQueue([{ id: 1, type: 'normal' }], 1);
    delete opponentMapOverride[matchDay];
    const missing = await runClubCamp({ roleIds: ids });
    assert.equal(missing.attacks, 0);
    assert.equal(targetTeamRequests.length, 0, 'No fallback to historical or future opponents');
    opponentMapOverride = null;
    console.log('PASS: target selection uses only the Shanghai match day, excludes other days from counts and queries, and skips missing days');
  }

  for (const [count, wrapped] of [[37, false], [42, true]]) {
    const ids = prepareQueue([{ id: 1, type: 'normal' }], 1);
    defenders = {};
    wrappedResponses = wrapped;
    roleStatistics = { statistics: { 'last:login:time': 1793066400 }, items: { 1017: { quantity: count } } };
    const sampled = await runClubCamp({ roleIds: ids, runType: 'camp_auto' });
    assert.equal(sampled.attacks, 0);
    assert.equal(sampled.failedMembers, 1);
    assert.match(sampled.detail[0].errors[0], /胜利不足 5 次（0\/5）/);
    assert.equal(getClubCampLogs(1)[0].status, 'partial');
    assert.equal(campDb.prepare('SELECT last_camp_status FROM club_camp_members WHERE role_id=?').get('1').last_camp_status, 'partial');
    assert.equal(sampled.detail[0].revivePillCount, count);
    const saved = accountDb.prepare('SELECT * FROM club_car_revive_pill_daily_stats WHERE role_id=?').all('1');
    assert.equal(saved.length, 1, 'Repeated camp logins update the same daily statistic');
    assert.equal(saved[0].revive_pill_count, count);
    assert.equal(saved[0].name, sampled.detail[0].name);
    assert.equal(saved[0].run_type, 'camp_auto');
    assert.ok(sampled.detail[0].revivePillSampledAt);
  }
  wrappedResponses = false;
  roleStatistics = { statistics: { 'last:login:time': 1793066400 } };
  {
    const ids = prepareQueue([{ id: 1, type: 'main' }, { id: 2, type: 'main' }]);
    defenders = {};
    playerDailyStats.set(path.join(config.uploadDir, '1.bin'), { attackCnt: 6, aSuccessCnt: 4 });
    playerDailyStats.set(path.join(config.uploadDir, '2.bin'), { attackCnt: 7, aSuccessCnt: 5 });
    const start = eventCount();
    const auto = await runClubCamp({ roleIds: ids, runType: 'camp_auto' });
    assert.equal(auto.failedMembers, 1);
    const checks = eventsSince(start).filter(row => JSON.parse(row.detail).stage === 'win_check');
    assert.equal(checks.length, 1);
    assert.match(checks[0].message, /4\/5/);
    assert.equal(checks[0].status, 'partial');
    assert.equal((await runClubCamp({ roleIds: ids, runType: 'camp_manual' })).failedMembers, 0);
  }
  console.log('PASS: camp logins update the shared revive pill daily statistics even without targets, handle wrapped responses, and upsert repeated samples');

  // Exercise role response wrappers, statistic aliases and Map payloads used by clients.
  for (const statistics of [
    { statistics: { 'last:login:time': 1793066400 } },
    { statistics: { lastLoginTime: '1793066400' } },
    { statisticsTime: { last_login_time: 1793066400 } },
    { statistics: {}, statisticsTime: new Map([['last:login:time', 1793066400]]) },
  ]) {
    const ids = prepareQueue([{ id: 1, type: 'normal' }], 1);
    roleStatistics = statistics;
    wrappedResponses = true;
    defenders = { '1': { roleId: 201, name: 'Initialized target', challengeCnt: 0 } };
    const start = sessionCommands.length;
    const logStart = eventCount();
    const initialized = await runClubCamp({ roleIds: ids });
    assert.equal(initialized.failedMembers, 0);
    assert.equal(initialized.attacks, 1);
    assert.deepEqual(sessionCommands.slice(start, start + 3).map(item => item.command), ['role_getroleinfo', 'system_custom', 'fight_startlevel']);
    assert.equal(sessionCommands.slice(start).filter(item => item.command === 'system_custom').length, 1);
    const memberLogs = eventsSince(logStart).map(log => ({ ...log, detail: JSON.parse(log.detail || '{}') })).filter(log => log.detail.roleId === '1');
    assert.ok(memberLogs.every(log => log.detail.runId === initialized.runId), 'All player logs must be tied to the same execution batch');
    const seedLog = memberLogs.findIndex(log => log.message.includes('会话初始化完成'));
    const attackLog = memberLogs.findIndex(log => log.detail.stage === 'attack');
    assert.ok(seedLog >= 0 && attackLog > seedLog, 'The log timeline must show session initialization before attack');
    const battleLog = memberLogs.find(log => log.detail.stage === 'battle');
    assert.equal(battleLog.detail.win, true);
    assert.equal(battleLog.detail.targetRoleId, '201');
    assert.equal(battleLog.detail.todayAttacks, 1);
    assert.equal(battleLog.detail.todayWins, 1);
    assert.ok(battleLog.detail.elapsedMs >= 0);
    assert.ok(memberLogs.some(log => log.message.includes('玩家执行结束')));
  }
  roleStatistics = { statistics: { 'last:login:time': 1793066400 } };
  for (const failure of ['seed', 'missing login time', 'invalid login time']) {
    const ids = prepareQueue([{ id: 1, type: 'normal' }], 1);
    failSeedSync = failure === 'seed';
    if (failure !== 'seed') roleStatistics = { statistics: failure === 'missing login time' ? {} : { 'last:login:time': 'invalid' } };
    const start = sessionCommands.length;
    const disconnectedBefore = disconnects;
    const logStart = eventCount();
    const failedInit = await runClubCamp({ roleIds: ids });
    assert.equal(failedInit.failedMembers, 1);
    assert.equal(failedInit.skippedMembers, 0, 'Session initialization failures are not BIN login failures');
    assert.equal(failedInit.attacks, 0);
    assert.match(failedInit.detail[0].errors[0], /营地会话初始化失败/);
    assert.ok(sessionCommands.slice(start).every(item => ['role_getroleinfo', 'system_custom'].includes(item.command)), 'Do not send business commands after failed initialization');
    assert.equal(disconnects, disconnectedBefore + 1, 'Always disconnect a failed session');
    assert.ok(eventsSince(logStart).some(row => row.status === 'partial' && row.message.includes(`执行异常 1 人（${failedInit.detail[0].name}）`)), 'The summary names the member whose session initialization failed');
    if (failure === 'seed') {
      const errorLog = eventsSince(logStart).find(row => row.status === 'error');
      const details = JSON.parse(errorLog.detail);
      assert.equal(details.command, 'system_custom');
      assert.equal(String(details.errorCode), '200020');
      assert.equal(details.timeoutMs, 5000);
      assert.deepEqual(details.params, { key: 'randomSeed' }, 'Command diagnostics retain useful parameters without dumping session seed or credentials');
      assert.match(eventsSince(logStart).find(row => row.status === 'failed').message, /命令 system_custom/);
    }
  }
  roleStatistics = { statistics: { 'last:login:time': 1793066400 } };
  failSeedSync = false;
  console.log('PASS: camp initializes role and random seed before business commands, handles wrapped/aliased statistics, and stops cleanly on initialization failure');

  let queueIds = prepareQueue([{ id: 1, type: 'main' }, { id: 2, type: 'normal' }]);
  defenders = { '1': { roleId: 201, name: 'Hard target', challengeCnt: 3 } };
  battleResolver = binPath => binPath.endsWith('1.bin');
  let result = await runClubCamp({ roleIds: queueIds });
  assert.deepEqual(logins.map(filename => path.basename(filename)), ['1.bin', '2.bin', '1.bin']);
  assert.deepEqual(attacks.map(attack => [path.basename(attack.playerBin), attack.challengeCnt]), [['2.bin', 3], ['1.bin', 4]]);
  assert.equal(result.detail.find(item => item.roleId === '1').queueReturns, 1);
  assert.equal(result.totalMembers, 2);
  assert.equal(result.attacks, 2);
  assert.ok(result.detail.every(item => !item.deferred));
  const requeuedSessions = sessionCommands.filter(item => item.command === 'club_attack' && item.client.url.endsWith('1.bin')).slice(-1);
  assert.equal(requeuedSessions.length, 1);
  const resumedClient = requeuedSessions[0].client;
  assert.deepEqual(sessionCommands.filter(item => item.client === resumedClient).slice(0, 2).map(item => item.command), ['role_getroleinfo', 'system_custom'], 'A requeued player initializes the new connection before resuming attacks');

  queueIds = prepareQueue([{ id: 1, type: 'main' }, { id: 2, type: 'main' }]);
  defenders = { '1': { roleId: 201, name: 'Normal target', challengeCnt: 0 } };
  const onlyMainLogStart = eventCount();
  result = await runClubCamp({ roleIds: queueIds });
  assert.equal(attacks.length, 0);
  assert.equal(logins.length, 1, 'An all-main queue without hell must stop instead of repeatedly logging in');
  assert.equal(result.waitingHellMembers, 2);
  assert.ok(eventsSince(onlyMainLogStart).some(row => row.message.includes('队列仅剩母猪玩家')));

  queueIds = prepareQueue([{ id: 1, type: 'main', lineups: ['毒爆'] }, { id: 2, type: 'main' }], 1);
  defenders = { '1': { roleId: 204, name: 'Hell poison', challengeCnt: 4 } };
  result = await runClubCamp({ roleIds: queueIds });
  assert.equal(result.noMatchMembers, 1);
  assert.equal(attacks.length, 1);
  assert.equal(path.basename(attacks[0].playerBin), '2.bin', 'A lineup ban for one main must not stop other mains who can attack that hell target');

  queueIds = prepareQueue([{ id: 1, type: 'main' }, { id: 2, type: 'normal', lineups: ['吕布'] }]);
  defenders = { '1': { roleId: 201, name: 'Unmatched target', challengeCnt: 0 } };
  result = await runClubCamp({ roleIds: queueIds });
  assert.equal(attacks.length, 0);
  assert.equal(result.noMatchMembers, 1);
  assert.equal(logins.length, 3, 'Deferred main checks once after the unmatched normal player finishes, then stops');

  queueIds = prepareQueue([
    { id: 1, type: 'main' },
    { id: 2, type: 'normal', lineups: ['毒爆'] },
    { id: 3, type: 'main' },
    { id: 4, type: 'normal', lineups: ['吕布'] },
  ]);
  defenders = { '1': { roleId: 201, name: 'Hard A', challengeCnt: 3 }, '2': { roleId: 202, name: 'Hard B', challengeCnt: 3 } };
  battleResolver = binPath => ['1.bin', '3.bin'].includes(path.basename(binPath));
  result = await runClubCamp({ roleIds: queueIds });
  assert.equal(result.failedMembers, 0);
  assert.equal(result.detail.length, 4, 'Requeues must not duplicate player summaries');
  assert.equal(result.attacks, 4);
  assert.equal(result.detail.find(item => item.roleId === '3').attacks, 1, 'A deferred player must retain earlier attacks');
  assert.deepEqual(attacks.map(attack => path.basename(attack.playerBin)), ['2.bin', '3.bin', '4.bin', '1.bin']);

  queueIds = prepareQueue([
    { id: 1, type: 'main' },
    { id: 2, type: 'normal', lineups: ['毒爆'] },
    { id: 3, type: 'main' },
    { id: 4, type: 'normal', lineups: ['吕布'] },
  ], 2);
  playerDailyStats.get(path.join(config.uploadDir, '1.bin')).attackCnt = 1;
  defenders = {
    '1': { roleId: 201, name: 'Hard A', challengeCnt: 3 },
    '2': { roleId: 202, name: 'Hard B', challengeCnt: 3 },
    '4': { roleId: 204, name: 'Hard C', challengeCnt: 3 },
  };
  battleResolver = binPath => ['1.bin', '3.bin'].includes(path.basename(binPath));
  result = await runClubCamp({ roleIds: queueIds });
  assert.equal(result.failedMembers, 0);
  assert.equal(result.detail.find(item => item.roleId === '3').queueReturns, 1);
  assert.equal(result.detail.find(item => item.roleId === '3').attacks, 2);
  assert.equal(result.detail.find(item => item.roleId === '3').todayAttacks, 2);
  assert.equal(result.detail.find(item => item.roleId === '1').attacks, 1);
  assert.equal(result.attacks, 6, 'Requeue must preserve prior/manual attacks and enforce the same total limit across visits');
  console.log('PASS: main players only attack hell, requeue behind normals, preserve earlier progress, and stop when no normal players remain');

  queueIds = prepareQueue([{ id: 1, type: 'normal' }], 6);
  defenders = Object.fromEntries([1, 2, 4, 5, 6].map((node, index) => [node, { roleId: 210 + index, name: `Target ${index}`, challengeCnt: index ? 3 : 0 }]));
  battleResolver = () => false;
  const switchLogStart = eventCount();
  result = await runClubCamp({ roleIds: queueIds });
  assert.deepEqual(attacks.map(attack => attack.targetId), [210, 210, 211, 212, 213, 214]);
  assert.equal(result.attacks, 6);
  assert.equal(result.detail[0].todayAttacks, 6);
  assert.equal(result.detail[0].skippedReason, 'daily attack limit reached');
  assert.ok(eventsSince(switchLogStart).some(row => row.message.includes('连续两次输给')));

  queueIds = prepareQueue([{ id: 1, type: 'normal' }]);
  defenders = { '1': { roleId: 210, name: 'Only target', challengeCnt: 0 } };
  battleResolver = () => false;
  result = await runClubCamp({ roleIds: queueIds });
  assert.equal(attacks.length, 2, 'If no alternative remains, stop instead of attacking a blocked opponent again');

  queueIds = prepareQueue([{ id: 1, type: 'normal' }], 3);
  defenders = { '1': { roleId: 210, name: 'Streak reset', challengeCnt: 0 } };
  markDefeatedOnWin = false;
  battleResolver = () => attacks.length === 1;
  const resetLogStart = eventCount();
  await runClubCamp({ roleIds: queueIds });
  assert.equal(attacks.length, 3);
  assert.ok(!eventsSince(resetLogStart).some(row => row.message.includes('连续两次输给')));

  queueIds = prepareQueue([{ id: 1, type: 'normal' }, { id: 2, type: 'normal' }], 2);
  defenders = { '1': { roleId: 210, name: 'Per-player block', challengeCnt: 0 } };
  battleResolver = () => false;
  result = await runClubCamp({ roleIds: queueIds });
  assert.equal(attacks.length, 4, 'One player blocking an opponent must not block it for another player');
  console.log('PASS: consecutive losses switch opponents, stop without alternatives, reset after a win, and stay within each player\'s total limit');

  queueIds = prepareQueue([{ id: 1, type: 'normal' }], 1);
  defenders = { '1': { roleId: 201, name: 'Changed target', challengeCnt: 0, failCnt: 0 } };
  beforeAttack = () => {
    if (attackRequests.length !== 1) return;
    defenders['1'].challengeCnt = 2;
    defenders['1'].failCnt = 1;
    throw new Error('[13000070] 当前数据已发生变化，请刷新后再试');
  };
  const refreshLogStart = eventCount();
  result = await runClubCamp({ roleIds: queueIds });
  assert.equal(result.failedMembers, 0);
  assert.equal(result.attacks, 1);
  assert.equal(result.detail[0].losses, 0);
  assert.equal(result.detail[0].errors.length, 0);
  assert.deepEqual(attackRequests.map(item => [item.challengeCnt, item.failCnt]), [[0, 0], [2, 1]]);
  assert.equal(campInfoRequests.length, 3, 'Refresh after conflict and after successful battle');
  assert.ok(eventsSince(refreshLogStart).some(row => row.status === 'warning' && row.message.includes('刷新后重新选择目标')));
  const conflictLog = eventsSince(refreshLogStart).find(row => row.status === 'error');
  assert.deepEqual(JSON.parse(conflictLog.detail).params, { targetId: 201, nodeId: 1, challengeCnt: 0, failCnt: 0, useItem: false });
  assert.equal(JSON.parse(conflictLog.detail).command, 'club_attack');

  queueIds = prepareQueue([{ id: 1, type: 'normal' }], 1);
  wrappedResponses = true;
  defenders = {
    '1': { roleId: 201, name: 'Already defeated', challengeCnt: 0 },
    '2': { roleId: 202, name: 'Available', challengeCnt: 3 },
  };
  beforeAttack = () => {
    if (attackRequests.length !== 1) return;
    defenders['1'].defeated = true;
    throw Object.assign(new Error('当前数据已发生变化'), { code: 13000070 });
  };
  result = await runClubCamp({ roleIds: queueIds });
  assert.equal(result.failedMembers, 0);
  assert.deepEqual(attackRequests.map(item => item.targetId), [201, 202]);
  assert.equal(result.attacks, 1);

  queueIds = prepareQueue([{ id: 1, type: 'normal' }], 4);
  defenders = {
    '1': { roleId: 201, name: 'First opponent', challengeCnt: 0 },
    '30': { roleId: 230, name: 'Persistent conflict', challengeCnt: 2, failCnt: 0 },
    '31': { roleId: 231, name: 'Next opponent', challengeCnt: 3 },
    '32': { roleId: 232, name: 'Another opponent', challengeCnt: 3 },
  };
  battleResolver = (_binPath, params) => params.targetId !== 201;
  beforeAttack = (_binPath, params) => {
    if (params.targetId === 230) throw new Error('[13000070] 当前数据已发生变化');
  };
  result = await runClubCamp({ roleIds: queueIds });
  assert.deepEqual(attackRequests.map(item => item.targetId), [201, 201, 230, 231, 232]);
  assert.equal(result.failedMembers, 0);
  assert.equal(result.attacks, 4, 'Rejected attacks do not consume a challenge');
  assert.equal(result.detail[0].wins, 2);
  assert.equal(result.detail[0].losses, 2);

  queueIds = prepareQueue([{ id: 1, type: 'normal' }]);
  defenders = { '1': { roleId: 201, name: 'Changed difficulty', challengeCnt: 3 } };
  beforeAttack = () => {
    defenders['1'].challengeCnt = 4;
    throw new Error('[13000070] 当前数据已发生变化');
  };
  result = await runClubCamp({ roleIds: queueIds });
  assert.equal(result.failedMembers, 0);
  assert.equal(result.attacks, 0);
  assert.equal(attackRequests.length, 1, 'New hell targets must still be excluded for normal players');

  for (const limit of ['attacks', 'wins']) {
    queueIds = prepareQueue([{ id: 1, type: 'normal' }], 2);
    defenders = { '1': { roleId: 201, name: 'Quota changed', challengeCnt: 0 } };
    beforeAttack = (binPath) => {
      const daily = playerDailyStats.get(binPath);
      if (limit === 'attacks') daily.attackCnt = 2;
      else daily.aSuccessCnt = 5;
      throw new Error('[13000070] 当前数据已发生变化');
    };
    result = await runClubCamp({ roleIds: queueIds });
    assert.equal(result.failedMembers, 0);
    assert.equal(result.attacks, 0);
    assert.equal(attackRequests.length, 1, 'Stop retries when fresh daily limits have been reached');
    assert.equal(result.detail[0].skippedReason, limit === 'attacks' ? 'daily attack limit reached' : 'daily win limit reached');
  }

  queueIds = prepareQueue([{ id: 1, type: 'normal', lineups: ['毒爆'] }], 1);
  defenders = { '1': { roleId: 201, name: 'Changed lineup', challengeCnt: 0 } };
  beforeAttack = () => {
    targetTeamResponses.set(201, teamResponse(LINEUP_RULES.find(rule => rule.name === '毒爆').required));
    throw new Error('[13000070] 当前数据已发生变化');
  };
  result = await runClubCamp({ roleIds: queueIds });
  assert.equal(result.failedMembers, 0);
  assert.equal(result.attacks, 0);
  assert.equal(attackRequests.length, 1, 'Refreshed lineups must still respect player bans');
  assert.equal(result.detail[0].skippedReason, 'no allowed lineup');

  queueIds = prepareQueue([{ id: 1, type: 'normal' }, { id: 2, type: 'normal' }], 1);
  defenders = { '1': { roleId: 201, name: 'Busy target', challengeCnt: 0 } };
  beforeAttack = (binPath) => {
    if (path.basename(binPath) === '1.bin') throw new Error('[13000070] 当前数据已发生变化');
  };
  result = await runClubCamp({ roleIds: queueIds });
  assert.equal(result.failedMembers, 1);
  assert.equal(result.attacks, 1, 'Other players continue after persistent conflicts');
  assert.equal(attackRequests.filter(item => path.basename(item.playerBin) === '1.bin').length, 4, 'One initial attempt plus three refreshed retries');
  assert.equal(result.detail[0].attacks, 0);
  assert.equal(result.detail[0].losses, 0);
  assert.match(result.detail[0].errors[0], /刷新重试 3 次后仍失败/);

  queueIds = prepareQueue([{ id: 1, type: 'normal' }], 2);
  markDefeatedOnWin = false;
  defenders = { '1': { roleId: 201, name: 'Intermittent conflict', challengeCnt: 0 } };
  beforeAttack = () => {
    if (attackRequests.length <= 3 || attackRequests.length === 5) throw new Error('[13000070] 当前数据已发生变化');
  };
  result = await runClubCamp({ roleIds: queueIds });
  assert.equal(result.failedMembers, 0, 'A successful battle resets the consecutive retry limit');
  assert.equal(result.attacks, 2);
  assert.equal(attackRequests.length, 6);

  queueIds = prepareQueue([{ id: 1, type: 'normal' }], 1);
  defenders = { '1': { roleId: 201, name: 'Other error', challengeCnt: 0 } };
  beforeAttack = () => { throw new Error('[999] different failure'); };
  result = await runClubCamp({ roleIds: queueIds });
  assert.equal(result.failedMembers, 1);
  assert.equal(attackRequests.length, 1);
  assert.equal(campInfoRequests.length, 1, 'Unrelated errors do not trigger stale-data refresh retries');
  beforeAttack = null;
  console.log('PASS: stale camp data refreshes target counters and lineups, reselects eligible targets, respects fresh daily limits, and bounds retries without counting rejected attacks');

  for (const changedLineup of [teamResponse([108, 112, 120]), {}]) {
    queueIds = prepareQueue([{ id: 1, type: 'normal', lineups: ['毒爆'] }], 1);
    defenders = { '1': { roleId: 201, name: 'Lineup changed after scan', challengeCnt: 0 } };
    targetTeamResponses.set(201, teamResponse([107, 116]));
    beforeTargetTeam = () => {
      if (targetTeamRequests.length === 2) targetTeamResponses.set(201, changedLineup);
    };
    result = await runClubCamp({ roleIds: queueIds });
    assert.equal(result.failedMembers, 0);
    assert.equal(attackRequests.length, 0, 'A newly forbidden or unknown lineup must not bypass bans using the scan cache');
    assert.equal(targetTeamRequests.length, 2, 'Stop after rejecting the freshly queried lineup instead of looping');
    assert.equal(result.detail[0].skippedReason, 'no allowed lineup');
  }

  queueIds = prepareQueue([{ id: 1, type: 'normal', lineups: ['毒爆'] }], 1);
  defenders = {
    '1': { roleId: 201, name: 'Newly forbidden', challengeCnt: 0 },
    '2': { roleId: 203, name: 'Still allowed', challengeCnt: 0 },
  };
  targetTeamResponses.set(201, teamResponse([107, 116]));
  beforeTargetTeam = () => {
    if (targetTeamRequests.length === 3) targetTeamResponses.set(201, teamResponse([108, 112, 120]));
  };
  result = await runClubCamp({ roleIds: queueIds });
  assert.equal(result.failedMembers, 0);
  assert.deepEqual(attacks.map(attack => attack.targetId), [203], 'Reselect another allowed opponent after the final query reveals a forbidden lineup');

  queueIds = prepareQueue([{ id: 1, type: 'normal' }], 1);
  defenders = { '1': { roleId: 201, name: 'Camp query failed', challengeCnt: 0 } };
  targetTeamFailures.add(201);
  result = await runClubCamp({ roleIds: queueIds });
  assert.equal(result.failedMembers, 1);
  assert.equal(attackRequests.length, 0, 'Do not attack when the fresh camp target query fails');
  assert.deepEqual(targetTeamRequests.map(request => request.command), ['club_gettargetteam'], 'Ordinary role queries cannot substitute for the camp query before attack');
  targetTeamFailures.clear();

  queueIds = prepareQueue([{ id: 1, type: 'normal' }], 1);
  defenders = { '1': { roleId: 201, name: 'Camp query conflict', challengeCnt: 0 } };
  beforeTargetTeam = () => {
    if (targetTeamRequests.length === 1) throw new Error('[13000070] 当前数据已发生变化');
  };
  result = await runClubCamp({ roleIds: queueIds });
  assert.equal(result.failedMembers, 0);
  assert.equal(result.attacks, 1);
  assert.equal(targetTeamRequests.length, 2, 'Refresh and retry when the camp target query itself returns a data conflict');
  console.log('PASS: each attack freshly queries its exact camp target, rejects changed forbidden/unknown lineups, reselects alternatives, and handles query errors safely');

  for (const retries of [0, 1, 2]) {
    queueIds = prepareQueue([{ id: 1, type: 'normal' }], 1);
    updateClubCampConfig({ maxDataRefreshRetries: retries });
    defenders = { '1': { roleId: 201, name: 'Configured retries', challengeCnt: 0 } };
    beforeAttack = () => { throw new Error('[13000070] 当前数据已发生变化'); };
    const configLogStart = eventCount();
    result = await runClubCamp({ roleIds: queueIds });
    assert.equal(result.failedMembers, 1);
    assert.equal(result.attacks, 0);
    assert.equal(attackRequests.length, retries + 1);
    assert.equal(campInfoRequests.length, retries + 1);
    const refreshLogs = eventsSince(configLogStart).filter(row => row.status === 'warning');
    assert.equal(refreshLogs.length, retries);
    if (retries) {
      assert.ok(refreshLogs.every(row => row.message.includes(`/${retries}）`)));
      assert.ok(result.detail[0].errors[0].includes(`刷新重试 ${retries} 次后仍失败`));
    }
  }
  updateClubCampConfig({ maxDataRefreshRetries: 3 });
  beforeAttack = null;
  console.log('PASS: configured retry limits control actual attack attempts, refreshes and logs; zero disables retries');
  const recentLogs = getClubCampLogs(1000);
  assert.ok(recentLogs.length > 200 && recentLogs.length <= 1000, 'Detailed logs can be retrieved beyond the old 200-row cap');
  assert.ok(recentLogs.every((log, index) => !index || recentLogs[index - 1].id > log.id));
  assert.ok(recentLogs.some(log => log.detail?.command === 'club_attack'));
  console.log('PASS: detailed logs retain batch IDs, initialization order, target counters, battle results, error commands/codes and timings');
  }
} finally {
  campDb.close();
  accountDb.close();
  const resolvedRoot = fs.realpathSync(root);
  assert.equal(path.dirname(resolvedRoot), fs.realpathSync(os.tmpdir()));
  assert.ok(path.basename(resolvedRoot).startsWith('club-camp-import-'));
  fs.rmSync(resolvedRoot, { recursive: true, force: true });
}
