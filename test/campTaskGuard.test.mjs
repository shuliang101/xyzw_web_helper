import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { test } from 'node:test'
import { CampTaskGuard, GuardedTaskClient, getCampPauseUntil } from '../server/services/campTaskGuard.js'
import { isWeirdTowerOpen } from '../server/shared/weirdTower.js'
import { ServerDailyTaskRunner } from '../server/services/taskExecutorService.js'

const at = (value) => new Date(value)
const campConfig = { enabled: true, campTime: '12:00' }

test('camp buffer uses Shanghai time and applies only to valid camp start times', () => {
  const cases = [
    ['12:00', '2026-10-21T03:39:59.999Z', null],
    ['12:00', '2026-10-21T03:40:00Z', '2026-10-21T04:20:00.000Z'],
    ['12:00', '2026-10-21T04:00:00Z', '2026-10-21T04:20:00.000Z'],
    ['12:00', '2026-10-21T04:19:59.999Z', '2026-10-21T04:20:00.000Z'],
    ['12:00', '2026-10-21T04:20:00Z', null],
    ['10:00', '2026-11-24T01:39:59.999Z', null],
    ['10:00', '2026-11-24T01:40:00Z', '2026-11-24T02:20:00.000Z'],
    ['10:00', '2026-11-24T02:00:00Z', '2026-11-24T02:20:00.000Z'],
    ['10:00', '2026-11-24T02:19:59.999Z', '2026-11-24T02:20:00.000Z'],
    ['10:00', '2026-11-24T02:20:00Z', null],
    ['21:59', '2026-11-26T13:40:00Z', '2026-11-26T14:19:00.000Z'],
    ['21:59', '2026-11-26T14:19:00Z', null],
    ['22:00', '2026-11-26T13:40:00Z', null],
    ['10:00', '2026-11-23T02:00:00Z', null],
    ['10:00', '2026-11-24T13:40:00Z', null],
    ['10:00', '2026-11-27T01:40:00Z', null],
  ]
  for (const [campTime, now, expected] of cases) {
    assert.equal(getCampPauseUntil({ enabled: true, campTime }, at(now))?.toISOString() ?? null, expected)
  }
  for (const config of [{ enabled: false, campTime: '12:00' }, { enabled: true, campTime: '24:00' }, { enabled: true, campTime: '12:60' }]) {
    assert.equal(getCampPauseUntil(config, at('2026-10-21T04:00:00Z')), null)
  }
})

const makeGuard = ({ now = '2026-10-21T03:39:00Z', config = campConfig, running = () => false, duringWait = () => {} } = {}) => {
  let currentTime = at(now)
  const guard = new CampTaskGuard({
    getConfig: () => config,
    isCampRunning: running,
    now: () => currentTime,
    wait: async (ms) => {
      assert.ok(ms > 0 && ms <= 60000)
      duringWait(currentTime)
      currentTime = new Date(currentTime.getTime() + ms)
    },
  })
  return { guard, now: () => currentTime, setTime: (value) => { currentTime = at(value) } }
}

test('waiting rechecks config each minute and waits for an overrun camp', async () => {
  let pauses = 0
  const messages = []
  let campRunning = true
  const clock = makeGuard({
    now: '2026-10-21T04:19:45Z',
    running: () => campRunning,
    duringWait: (now) => { if (now >= at('2026-10-21T04:20:00Z')) campRunning = false },
  })
  await clock.guard.waitUntilAvailable({ onPause: () => pauses++, onLog: (message) => messages.push(message) })
  assert.equal(clock.now().toISOString(), '2026-10-21T04:21:00.000Z')
  assert.equal(pauses, 1)
  assert.equal(messages.length, 2)

  const config = { ...campConfig }
  const disabled = makeGuard({ now: '2026-10-21T04:00:00Z', config, duringWait: () => { config.enabled = false } })
  await disabled.guard.waitUntilAvailable()
  assert.equal(disabled.now().toISOString(), '2026-10-21T04:01:00.000Z')

  const changed = { ...campConfig }
  const rescheduled = makeGuard({ now: '2026-10-21T04:00:00Z', config: changed, duringWait: () => { changed.campTime = '15:00' } })
  await rescheduled.guard.waitUntilAvailable()
  assert.equal(rescheduled.now().toISOString(), '2026-10-21T04:01:00.000Z')
})

test('new task does not authenticate or connect inside the camp buffer', async () => {
  const clock = makeGuard({ now: '2026-10-21T04:00:00Z' })
  const events = []
  const client = new GuardedTaskClient({
    guard: clock.guard,
    createClient: async () => {
      events.push(['login', clock.now().toISOString()])
      return { connect: async () => events.push(['connect']), disconnect() {} }
    },
    restoreSession: async () => assert.fail('first connection does not need restoration'),
  })
  await client.connect()
  assert.deepEqual(events, [['login', '2026-10-21T04:20:00.000Z'], ['connect']])
  client.disconnect()
})

test('active task disconnects, preserves its next command and restores its formation after camp', async () => {
  const events = []
  let clientCount = 0
  const clock = makeGuard({ duringWait: () => assert.equal(client.client, null) })
  const client = new GuardedTaskClient({
    guard: clock.guard,
    createClient: async () => {
      const id = ++clientCount
      events.push([id, 'login', clock.now().toISOString()])
      return {
        connect: async () => events.push([id, 'connect']),
        disconnect: () => events.push([id, 'disconnect']),
        sendWithPromise: async (command, params) => {
          events.push([id, command, params])
          return command === 'presetteam_getinfo' ? { presetTeamInfo: { useTeamId: 1 } } : {}
        },
      }
    },
    restoreSession: async (raw) => raw.sendWithPromise('role_getroleinfo', {}),
  })
  await client.sendWithPromise('presetteam_getinfo')
  await client.sendWithPromise('presetteam_saveteam', { teamId: 3 })
  clock.setTime('2026-10-21T03:40:00Z')
  await client.sendWithPromise('fight_starttower', {})
  assert.equal(clientCount, 2)
  assert.deepEqual(events.slice(4), [
    [1, 'disconnect'],
    [2, 'login', '2026-10-21T04:20:00.000Z'],
    [2, 'connect'],
    [2, 'role_getroleinfo', {}],
    [2, 'presetteam_saveteam', { teamId: 3 }],
    [2, 'fight_starttower', {}],
  ])
  client.disconnect()
})

test('a login that crosses the buffer boundary is disconnected and retried after camp', async () => {
  let logins = 0
  let disconnects = 0
  const clock = makeGuard()
  const client = new GuardedTaskClient({
    guard: clock.guard,
    createClient: async () => {
      logins++
      return {
        connect: async () => { if (logins === 1) clock.setTime('2026-10-21T03:40:00Z') },
        disconnect: () => disconnects++,
      }
    },
    restoreSession: async () => {},
  })
  await client.connect()
  assert.equal(logins, 2)
  assert.equal(disconnects, 1)
  assert.equal(clock.now().toISOString(), '2026-10-21T04:20:00.000Z')
  client.disconnect()
})

test('resumed runner refreshes role info and random seed exactly once', async () => {
  const commands = []
  const raw = {
    sendWithPromise: async (command, params) => {
      commands.push([command, params])
      return { role: { statistics: { 'last:login:time': 1792555200 } } }
    },
  }
  const runner = new ServerDailyTaskRunner(raw)
  await runner.restoreSession(raw)
  assert.equal(commands.length, 2)
  assert.equal(commands[0][0], 'role_getroleinfo')
  assert.equal(commands[1][0], 'system_custom')
  assert.equal(commands[1][1].key, 'randomSeed')
  assert.ok(Number.isInteger(commands[1][1].value))
})

test('scheduler deduplicates delayed triggers and rereads enabled tasks before resuming', async () => {
  const context = vm.createContext({ console: { log() {}, warn() {}, error() {} }, setTimeout: (callback) => { callback() } })
  const synthetic = (exports) => new vm.SyntheticModule(Object.keys(exports), function () {
    for (const [key, value] of Object.entries(exports)) this.setExport(key, value)
  }, { context })
  let enabledTasks = [{ id: 1, name: 'daily', enabled: true }]
  let completed = 0
  const registrations = []
  const modules = {
    'node-cron': synthetic({ default: { validate: () => true, schedule: (expr, callback, options) => {
      registrations.push({ expr, callback, options })
      return { stop() {} }
    } } }),
    './scheduledTaskService.js': synthetic({ getAllEnabledTasks: () => enabledTasks, updateLastRun: () => completed++, createRunLog() {}, updateRunLog() {} }),
    '../utils/gameWebSocket.js': synthetic({ GameWebSocketClient: class {}, buildGameWsUrl() {}, transformBinToToken() {} }),
    '../shared/weirdTower.js': synthetic({ isWeirdTowerOpen }),
    './taskExecutorService.js': synthetic({ ServerDailyTaskRunner }),
    './binService.js': synthetic({ getBinById() {} }),
    './clubCampService.js': synthetic({ getClubCampConfig: () => campConfig }),
    './clubCampScheduler.js': synthetic({ clubCampScheduler: { running: false } }),
    './campTaskGuard.js': synthetic({ CampTaskGuard, GuardedTaskClient }),
  }
  const source = new vm.SourceTextModule(fs.readFileSync('server/services/taskScheduler.js', 'utf8'), { context })
  await source.link((specifier) => modules[specifier])
  await source.evaluate()
  const { scheduler } = source.namespace
  let release
  scheduler.campGuard = { waitUntilAvailable: () => new Promise(resolve => { release = resolve }) }
  let runs = 0
  scheduler.runTask = async () => runs++
  const first = scheduler._executeTask(1, 'daily')
  await scheduler._executeTask(1, 'daily')
  assert.equal(runs, 0)
  release()
  await first
  assert.equal(runs, 1)
  assert.equal(completed, 1)
  assert.equal(scheduler.runningTasks.size, 0)

  const disabled = scheduler._executeTask(1, 'daily')
  enabledTasks = []
  release()
  await disabled
  assert.equal(runs, 1)
  assert.equal(completed, 1)
  assert.equal(scheduler.runningTasks.size, 0)

  scheduler._registerTask({ id: 2, name: 'multi', runType: 'daily', runTimes: ['11:50', '12:10'] })
  scheduler._registerTask({ id: 3, name: 'cron', runType: 'cron', cronExpression: '*/5 * * * *' })
  assert.deepEqual(registrations.map(item => item.expr), ['50 11 * * *', '10 12 * * *', '*/5 * * * *'])
  assert.ok(registrations.every(item => item.options.timezone === 'Asia/Shanghai'))
  scheduler.stop()
})
