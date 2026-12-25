/**
 * 定时任务调度器
 * 使用 node-cron 管理定时任务
 */
import cron from 'node-cron'
import { getAllEnabledTasks, updateLastRun, createRunLog, updateRunLog } from './scheduledTaskService.js'
import { GameWebSocketClient, buildGameWsUrl, transformBinToToken } from '../utils/gameWebSocket.js'
import { isWeirdTowerOpen } from '../shared/weirdTower.js'
import { ServerDailyTaskRunner } from './taskExecutorService.js'
import { getBinById } from './binService.js'
import { getClubCampConfig } from './clubCampService.js'
import { clubCampScheduler } from './clubCampScheduler.js'
import { CampTaskGuard, GuardedTaskClient } from './campTaskGuard.js'

const formatShanghaiTime = (date = new Date()) => new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
}).format(date)

const allowedTaskNames = new Set(['startBatch', 'climbTower', 'batchUseAndMergeItems'])

class TaskScheduler {
  constructor() {
    this.jobs = new Map() // taskId -> cron.ScheduledTask[]
    this.runningTasks = new Set() // 正在执行的 taskId
    this.campGuard = new CampTaskGuard({
      getConfig: getClubCampConfig,
      isCampRunning: () => clubCampScheduler.running,
    })
  }

  start() {
    console.log('[Scheduler] 启动定时任务调度器...')
    this._loadAndRegister()
  }

  reload() {
    console.log('[Scheduler] 重新加载定时任务...')
    for (const [, job] of this.jobs) {
      ;(Array.isArray(job) ? job : [job]).forEach(item => item.stop())
    }
    this.jobs.clear()
    this._loadAndRegister()
  }

  stop() {
    for (const [, job] of this.jobs) {
      ;(Array.isArray(job) ? job : [job]).forEach(item => item.stop())
    }
    this.jobs.clear()
    console.log('[Scheduler] 调度器已停止')
  }

  _loadAndRegister() {
    try {
      const tasks = getAllEnabledTasks()
      console.log(`[Scheduler] 加载了 ${tasks.length} 个定时任务`)
      for (const task of tasks) {
        this._registerTask(task)
      }
    } catch (err) {
      console.error('[Scheduler] 加载任务失败:', err)
    }
  }

  _buildCronExpressions(task) {
    if (task.runType === 'cron' && task.cronExpression) {
      return [task.cronExpression]
    }
    if (task.runType === 'daily' && (task.runTimes?.length || task.runTime)) {
      const times = task.runTimes?.length ? task.runTimes : [task.runTime]
      return times.map(time => {
        const [hour, minute] = time.split(':')
        return `${minute} ${hour} * * *`
      })
    }
    return null
  }

  _registerTask(task) {
    const cronExprs = this._buildCronExpressions(task)
    if (!cronExprs?.length) {
      console.warn(`[Scheduler] 任务 ${task.id} (${task.name}) 没有有效的调度表达式，跳过`)
      return
    }

    if (cronExprs.some(expr => !cron.validate(expr))) {
      console.warn(`[Scheduler] 任务 ${task.id} (${task.name}) cron 表达式无效: ${cronExprs.join(', ')}，跳过`)
      return
    }

    const jobs = cronExprs.map(cronExpr => cron.schedule(cronExpr, () => {
      this._executeTask(task.id, task.name)
    }, { timezone: 'Asia/Shanghai' }))

    this.jobs.set(task.id, jobs)
    console.log(`[Scheduler] 注册任务: ${task.name} (${cronExprs.join(', ')})`)
  }

  async _executeTask(taskId, taskName) {
    if (this.runningTasks.has(taskId)) {
      console.log(`[Scheduler] 任务 ${taskName} 正在执行中，跳过本次触发`)
      return
    }

    this.runningTasks.add(taskId)
    console.log(`[Scheduler] 开始执行任务: ${taskName}`)

    try {
      await this.campGuard.waitUntilAvailable({
        onLog: (message) => console.log(`[Scheduler] ${taskName}: ${message}`),
      })
      const tasks = getAllEnabledTasks()
      const task = tasks.find(t => t.id === taskId)
      if (!task || !task.enabled) {
        console.log(`[Scheduler] 任务 ${taskName} 已禁用，跳过`)
        return
      }

      await this.runTask(task)
      updateLastRun(taskId)
    } catch (err) {
      console.error(`[Scheduler] 任务 ${taskName} 执行失败:`, err)
    } finally {
      this.runningTasks.delete(taskId)
    }
  }

  async runTask(task) {
    // binIds: 存储的是 bin 文件 ID 数组
    const { binIds, taskSettings, userId, selectedTasks } = task
    if (!binIds || binIds.length === 0) {
      console.log(`[Scheduler] 任务 ${task.name} 没有配置角色，跳过`)
      return
    }

    const tasksToRun = (selectedTasks && selectedTasks.length > 0 ? selectedTasks : ['startBatch'])
      .filter((taskName) => allowedTaskNames.has(taskName))

    if (tasksToRun.length === 0) {
      console.log(`[Scheduler] 任务 ${task.name} 未包含可执行项，按默认日常任务执行`)
      tasksToRun.push('startBatch')
    }

    for (const binId of new Set(binIds)) {
      const bin = getBinById(userId, binId)
      if (!bin) {
        console.warn(`[Scheduler] bin ${binId} 不存在或无权限，跳过`)
        continue
      }

      const logId = createRunLog(task.id, userId, String(binId))
      const logs = []

      if (tasksToRun.every(name => name === 'batchUseAndMergeItems') && !isWeirdTowerOpen()) {
        updateRunLog(logId, 'success', [{ time: formatShanghaiTime(), message: '不在怪异塔开放时间，已跳过', type: 'info' }])
        continue
      }
      let wsClient = null
      try {
        console.log(`[Scheduler] 登录角色: ${bin.originalName} (bin ${binId})`)
        const callbacks = {
          onLog: (entry) => {
            logs.push(entry)
            console.log(`[${task.name}][${bin.originalName}] ${entry.message}`)
          },
          onProgress: () => {},
        }
        let runner
        wsClient = new GuardedTaskClient({
          guard: this.campGuard,
          createClient: async () => {
            const tokenStr = await transformBinToToken(bin.filePath)
            return new GameWebSocketClient(buildGameWsUrl(tokenStr), { autoReconnect: false })
          },
          restoreSession: (client) => runner.restoreSession(client),
          onLog: (message, type) => callbacks.onLog({ time: formatShanghaiTime(), message, type }),
        })
        runner = new ServerDailyTaskRunner(wsClient, taskSettings || {})
        await wsClient.connect()

        for (const taskName of new Set(tasksToRun)) {
          if (taskName === 'batchUseAndMergeItems' && !isWeirdTowerOpen()) {
            callbacks.onLog({ time: formatShanghaiTime(), message: '不在怪异塔开放时间，已跳过', type: 'info' })
            continue
          }
          await runner.runByName(taskName, callbacks)
        }

        updateRunLog(logId, 'success', logs)
        console.log(`[Scheduler] ${bin.originalName} 执行完成`)
      } catch (err) {
        logs.push({ time: formatShanghaiTime(), message: `执行失败: ${err.message}`, type: 'error' })
        updateRunLog(logId, 'failed', logs)
        console.error(`[Scheduler] ${bin.originalName} 执行失败:`, err.message)
      } finally {
        wsClient?.disconnect()
      }

      await new Promise(resolve => setTimeout(resolve, 2000))
    }
  }
}

export const scheduler = new TaskScheduler()
