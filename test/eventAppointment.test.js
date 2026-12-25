import test from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/loadModule.js';
import { isWeirdTowerOpen } from '../server/shared/weirdTower.js';
import * as events from '../server/shared/eventAppointment.js';
import { ServerDailyTaskRunner } from '../server/services/taskExecutorService.js';
import { normalizeTowerTasks } from '../src/utils/batch/constants.js';

const { DailyTaskRunner } = await loadModule(new URL('../src/utils/dailyTaskRunner.js', import.meta.url), {
  '../../server/shared/eventAppointment.js': events,
  '@/stores/tokenStore': {},
  '@/utils/dailySettingsStorage': {},
  '@/utils/studyQuestionsFromJSON.js': {},
}, { setTimeout: fn => fn() });

for (const backend of [true, false]) {
  for (const enabled of [undefined, false]) {
    test((backend ? '后台' : '前端') + (enabled === false ? '关闭预约后不查询赛事' : '旧版日常设置默认执行一次赛事预约'), async () => {
      const calls = [];
      const settings = { taskDelay: 0, commandDelay: 0, arenaEnable: false, bossTimes: 0 };
      if (enabled !== undefined) settings.appointEvent = enabled;
      const role = { study: { maxCorrectNum: 10, beginTime: Date.now() / 1000 }, statistics: {} };
      async function send(cmd) {
        calls.push(cmd);
        if (cmd === 'role_getroleinfo') return { role };
        if (cmd === 'pkroom_getfightroominfo') return { roomInfo: { roomId: 'room-1' } };
        return {};
      }
      if (backend) {
        await new ServerDailyTaskRunner({ sendWithPromise: send }, settings).runByName('startBatch');
      } else {
        const runner = new DailyTaskRunner({
          sendGetRoleInfo: () => send('role_getroleinfo'),
          sendMessageWithPromise: (_, cmd) => send(cmd),
        }, settings);
        await runner.run('demo', {}, settings);
      }
      assert.deepEqual(calls.filter(c => c.startsWith('pkroom_')), enabled === false ? [] : ['pkroom_getfightroominfo', 'pkroom_appoint']);
      assert.ok(calls.includes('task_claimdailyreward'));
    });
  }
}

test('空赛事、已预约和未开放均跳过，不发送预约', async () => {
  for (const info of [{}, {roomInfo:{roomId:''}}, {roomId:'0'}, {roomId:'r',myInfo:{isAppointed:true}}, new Error('[200160] 未开放')]) {
    const calls = [];
    await events.appointEvent(async cmd => {
      calls.push(cmd);
      if (info instanceof Error) throw info;
      return info;
    }, () => {});
    assert.deepEqual(calls, ['pkroom_getfightroominfo']);
  }
});

test('预约识别已预约提示，超时只报错不重发', async () => {
  for (const text of ['[1004] 已经预约', '服务器错误: 123 - 感谢您预约本场比赛，开赛后可领取奖励', 'timeout']) {
    let writes = 0;
    const attempt = events.appointEvent(async cmd => {
      if (cmd === 'pkroom_getfightroominfo') return {roomId:'a'};
      writes++;
      throw new Error(text);
    }, () => {});
    if (text === 'timeout') await assert.rejects(attempt, /timeout/);
    else await attempt;
    assert.equal(writes, 1);
  }
});

test('怪异塔组合和单项互斥，保留独立爬塔', () => {
  const combo = 'batchUseAndMergeItems';
  assert.deepEqual(normalizeTowerTasks([combo, 'batchUseItems', 'batchClaimFreeEnergy', 'batchMergeItems', 'climbWeirdTower']), [combo, 'climbWeirdTower']);
  assert.deepEqual(normalizeTowerTasks([combo, 'batchUseItems'], [combo]), ['batchUseItems']);
});

test('后台独立怪异塔任务在未开放时跳过，不执行日常', async () => {
  const calls = [];
  const runner = new ServerDailyTaskRunner({async sendWithPromise(cmd) {
    calls.push(cmd);
    if (cmd === 'mergebox_getinfo') throw new Error('[200160] 模块未开启');
    return {role:{}};
  }});
  await runner.runByName('batchUseAndMergeItems');
  assert.deepEqual(calls, ['role_getroleinfo', 'mergebox_getinfo']);
});


test('怪异塔活动按北京时间开关，不受设备时区影响', () => {
  const open = Date.parse('2026-12-25T12:00:00+08:00');
  assert.equal(isWeirdTowerOpen(open - 1), false);
  assert.equal(isWeirdTowerOpen(open), true);
  assert.equal(isWeirdTowerOpen(Date.parse('2027-01-01T00:00:00+08:00')), false);
  assert.equal(isWeirdTowerOpen(open + 21 * 86400000), true);
});

test('后台怪异塔使用已有钥匙，未达成的奖励不影响收尾', async () => {
  const calls = [];
  const runner = new ServerDailyTaskRunner({async sendWithPromise(cmd, params) {
    calls.push(cmd);
    if (cmd === 'role_getroleinfo') return {role:{}};
    if (cmd === 'evotower_getinfo') return {evoTower:{lotteryLeftCnt:1}};
    assert.equal(params.actType, 1);
    if (cmd === 'mergebox_getinfo') return {mergeBox:{gridMap:{}}};
    if (cmd === 'mergebox_claimcostprogress') throw new Error('[3500020] 没有可领取的奖励');
    return {};
  }});
  await runner.runByName('batchUseAndMergeItems');
  assert.equal(calls.filter(c => c === 'mergebox_openbox').length, 1);
  assert.equal(calls.at(-1), 'mergebox_claimcostprogress');
});
