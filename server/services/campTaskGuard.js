import { isCampOpen, SHANGHAI_TIME_ZONE } from '../shared/campSchedule.js'

const MINUTE_MS = 60 * 1000
const DAY_MS = 24 * 60 * MINUTE_MS
const BUFFER_MS = 20 * MINUTE_MS
const shanghaiClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: SHANGHAI_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

export const getCampPauseUntil = (config, now = new Date()) => {
  if (!config.enabled) return null
  const match = /^(\d{2}):(\d{2})$/.exec(config.campTime || '')
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return null
  const parts = Object.fromEntries(shanghaiClock.formatToParts(now)
    .filter(({ type }) => type !== 'literal').map(({ type, value }) => [type, Number(value)]))
  const clockMs = ((parts.hour * 60 + parts.minute) * 60 + parts.second) * 1000 + now.getUTCMilliseconds()
  const campMs = (Number(match[1]) * 60 + Number(match[2])) * MINUTE_MS
  const difference = ((clockMs - campMs + DAY_MS / 2 + DAY_MS) % DAY_MS) - DAY_MS / 2
  if (difference < -BUFFER_MS || difference >= BUFFER_MS) return null
  const scheduledTime = now.getTime() - difference
  if (!isCampOpen(new Date(scheduledTime))) return null
  return new Date(scheduledTime + BUFFER_MS)
}

export class CampTaskGuard {
  constructor({ getConfig, isCampRunning = () => false, now = () => new Date(), wait = (ms) => new Promise(resolve => setTimeout(resolve, ms)) }) {
    this.getConfig = getConfig
    this.isCampRunning = isCampRunning
    this.now = now
    this.wait = wait
  }

  async waitUntilAvailable({ onPause = () => {}, onLog = () => {} } = {}) {
    let paused = false
    while (true) {
      const now = this.now()
      const until = getCampPauseUntil(this.getConfig(), now)
      if (!until && !this.isCampRunning()) break
      if (!paused) {
        onPause()
        onLog('营地任务优先，普通任务暂停，避开营地时间前后 20 分钟', 'warning')
        paused = true
      }
      await this.wait(until ? Math.min(MINUTE_MS, until.getTime() - now.getTime()) : MINUTE_MS)
    }
    if (paused) onLog('营地避让结束，恢复普通任务', 'info')
  }
}

export class GuardedTaskClient {
  constructor({ guard, createClient, restoreSession, onLog }) {
    this.guard = guard
    this.createClient = createClient
    this.restoreSession = restoreSession
    this.onLog = onLog
    this.client = null
    this.resumeNeeded = false
    this.formation = null
  }

  async connect() {
    while (true) {
      await this.guard.waitUntilAvailable({
        onPause: () => {
          if (this.client) {
            this.resumeNeeded = true
            this.disconnect()
          }
        },
        onLog: this.onLog,
      })
      if (this.client) return
      this.client = await this.createClient()
      await this.client.connect()
      await this.guard.waitUntilAvailable({
        onPause: () => {
          this.resumeNeeded = true
          this.disconnect()
        },
        onLog: this.onLog,
      })
      if (!this.client) continue
      if (this.resumeNeeded) {
        try {
          await this.restoreSession(this.client)
          if (this.formation !== null) {
            await this.client.sendWithPromise('presetteam_saveteam', { teamId: this.formation }, 5000)
          }
          this.resumeNeeded = false
        } catch (error) {
          this.disconnect()
          throw error
        }
      }
      return
    }
  }

  async sendWithPromise(command, params = {}, timeout = 8000) {
    await this.connect()
    const result = await this.client.sendWithPromise(command, params, timeout)
    if (command === 'presetteam_getinfo') {
      this.formation = result?.presetTeamInfo?.useTeamId ?? this.formation
    } else if (command === 'presetteam_saveteam') {
      this.formation = params.teamId ?? this.formation
    }
    return result
  }

  disconnect() {
    this.client?.disconnect()
    this.client = null
  }
}
