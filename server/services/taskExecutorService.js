/**
 * 后端任务执行服务
 * 移植自 src/utils/dailyTaskRunner.js 及 src/utils/batch/
 */

import fs from 'fs'
import { addEventAppointment } from '../shared/eventAppointment.js'
import { runMergeTask, towerErrorCode } from '../shared/weirdTower.js'

const generateRandomSeed = (lastLoginTime) => {
  if (!lastLoginTime) return 0
  let seed = Number(lastLoginTime) | 0
  seed ^= 2118920861
  seed = ((seed << 16) | (seed >>> 16)) >>> 0
  seed ^= 797788954
  seed ^= 1513922175
  return seed >>> 0
}

const pickArenaTargetId = (targets) => {
  if (!targets) return null
  if (Array.isArray(targets)) {
    const candidate = targets[0]
    return candidate?.roleId || candidate?.id || candidate?.targetId
  }
  const candidate = targets?.rankList?.[0] || targets?.roleList?.[0] || targets?.targets?.[0] || targets?.targetList?.[0] || targets?.list?.[0]
  if (candidate) {
    if (candidate.roleId) return candidate.roleId
    if (candidate.id) return candidate.id
    if (candidate.targetId) return candidate.targetId
  }
  return targets?.roleId || targets?.id || targets?.targetId
}

const SHANGHAI_TIME_ZONE = 'Asia/Shanghai'

const getShanghaiParts = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: SHANGHAI_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  return Object.fromEntries(
    parts.filter(({ type }) => type !== 'literal').map(({ type, value }) => [type, value]),
  )
}

const shanghaiDateKey = (date = new Date()) => {
  const { year, month, day } = getShanghaiParts(date)
  return `${year}-${month}-${day}`
}

const shanghaiWeekday = (date = new Date()) => {
  const { year, month, day } = getShanghaiParts(date)
  return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))).getUTCDay()
}

const formatShanghaiTime = (date = new Date()) => {
  const { hour, minute, second } = getShanghaiParts(date)
  return `${hour}:${minute}:${second}`
}

const isTodayAvailable = (statisticsTime) => {
  if (!statisticsTime) return true
  const today = shanghaiDateKey()
  const recordDate = shanghaiDateKey(new Date(Number(statisticsTime) * 1000))
  return today !== recordDate
}

const getTodayBossId = () => {
  const DAY_BOSS_MAP = [9904, 9905, 9901, 9902, 9903, 9904, 9905]
  return DAY_BOSS_MAP[shanghaiWeekday()]
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const extraCardRewards = [
  { name: '七日奖励礼包', cardId: 4001 },
  { name: '限时礼包', cardId: 4002 },
  { name: '永久卡礼包', cardId: 4003 },
]

const loadStudyQuestions = () => {
  const candidates = [
    new URL('../assets/answer.json', import.meta.url),
    new URL('../../dist/answer.json', import.meta.url),
    new URL('../../public/answer.json', import.meta.url),
  ]

  for (const fileUrl of candidates) {
    try {
      const questions = JSON.parse(fs.readFileSync(fileUrl, 'utf8'))
      if (Array.isArray(questions)) return questions
    } catch {
      // 尝试下一个部署位置
    }
  }

  console.error('[DailyTask] 未找到答题题库 answer.json')
  return []
}

const studyQuestions = loadStudyQuestions()

const normalizeQuestion = (value) =>
  String(value || '').replace(/\s+/g, '').toLowerCase()

const findStudyAnswer = (question) => {
  const normalizedQuestion = normalizeQuestion(question)
  if (!normalizedQuestion) return null

  const matched = studyQuestions.find((item) => {
    const name = normalizeQuestion(item?.name)
    return name && (normalizedQuestion.includes(name) || name.includes(normalizedQuestion))
  })
  return matched?.value ?? null
}

const isStudyCompletedThisWeek = (study) => {
  const maxCorrectNum = Number(study?.maxCorrectNum || 0)
  const beginTime = Number(study?.beginTime || 0)
  if (maxCorrectNum < 10 || beginTime <= 0) return false

  const now = new Date()
  const { year, month, day } = getShanghaiParts(now)
  const weekStart = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)))
  weekStart.setUTCDate(weekStart.getUTCDate() - ((shanghaiWeekday(now) + 6) % 7))
  const completedDate = shanghaiDateKey(new Date(beginTime * 1000))
  return completedDate >= weekStart.toISOString().slice(0, 10)
}

const battleCommands = new Set([
  'fight_startareaarena',
  'fight_startpvp',
  'fight_starttower',
  'fight_startboss',
  'fight_startlegionboss',
  'fight_startdungeon',
])

const isIgnorableRewardError = (error) => {
  const message = String(error?.message || '')
  return message.includes('[-10006]') || message.includes('[1400010]')
}

const isArenaActivityOpen = (date = new Date()) => {
  const hour = Number(getShanghaiParts(date).hour)
  return hour >= 6 && hour < 22
}

const isTaskMarkedCompleted = (completedTasks, taskId) => {
  if (!completedTasks) return false
  const rawValue = Array.isArray(completedTasks)
    ? completedTasks[taskId]
    : completedTasks[taskId] ?? completedTasks[String(taskId)]
  return rawValue === -1 || rawValue === '-1'
}

const getItemQuantity = (items, itemId) => {
  if (!items) return 0
  if (Array.isArray(items)) {
    const target = items.find((item) => Number(item?.id ?? item?.itemId) === Number(itemId))
    return Number(target?.quantity ?? target?.num ?? 0)
  }
  const record = items[itemId] ?? items[String(itemId)]
  if (record && typeof record === 'object') {
    return Number(record.quantity ?? record.num ?? 0)
  }
  return Number(record ?? 0)
}

export class ServerDailyTaskRunner {
  constructor(wsClient, settings = {}) {
    this.wsClient = wsClient
    this.settings = {
      arenaFormation: 1,
      towerFormation: 1,
      bossFormation: 1,
      bossTimes: 2,
      claimBottle: true,
      payRecruit: true,
      openBox: true,
      arenaEnable: true,
      claimHangUp: true,
      claimEmail: true,
      blackMarketPurchase: true,
      appointEvent: true,
      commandDelay: 500,
      taskDelay: 500,
      ...settings,
    }
    this.callbacks = {}
    this.battleVersion = null
  }

  log(message, type = 'info') {
    const entry = { time: formatShanghaiTime(), message, type }
    if (this.callbacks?.onLog) this.callbacks.onLog(entry)
    return entry
  }

  async restoreSession(client) {
    const response = await client.sendWithPromise('role_getroleinfo', {}, 10000)
    const stats = response?.role?.statistics ?? response?.role?.statisticsTime ?? {}
    const lastLoginTime = stats['last:login:time'] ?? stats.lastLoginTime ?? stats.last_login_time
    if (lastLoginTime) {
      await client.sendWithPromise('system_custom', {
        key: 'randomSeed',
        value: generateRandomSeed(Number(lastLoginTime)),
      }, 5000)
    }
  }

  async executeGameCommand(cmd, params = {}, description = '', timeout = 8000) {
    try {
      if (description) this.log(`执行: ${description}`)
      if (battleCommands.has(cmd) && this.battleVersion !== null && this.battleVersion !== undefined) {
        params = { battleVersion: this.battleVersion, ...params }
      }
      const result = await this.wsClient.sendWithPromise(cmd, params, timeout)
      await sleep(this.settings.commandDelay)
      if (description) this.log(`${description} - 成功`, 'success')
      return result
    } catch (error) {
      await sleep(this.settings.commandDelay)
      if (description) this.log(`${description} - 失败: ${error.message}`, 'error')
      throw error
    }
  }

  async executeOptionalGameCommand(cmd, params = {}, description = '', timeout = 8000) {
    try {
      return await this.executeGameCommand(cmd, params, description, timeout)
    } catch (error) {
      if (isIgnorableRewardError(error)) {
        this.log(`${description} - 跳过: ${error.message}`, 'warning')
        return null
      }
      throw error
    }
  }

  async runStudy(roleData) {
    if (isStudyCompletedThisWeek(roleData?.study)) {
      this.log('本周答题已完成，自动跳过', 'success')
      return
    }

    const startResponse = await this.executeGameCommand(
      'study_startgame',
      {},
      '开始答题',
      8000,
    )
    const questionList = startResponse?.questionList
    const studyId = startResponse?.role?.study?.id

    if (!Array.isArray(questionList) || questionList.length === 0) {
      throw new Error('答题响应中未找到题目列表')
    }
    if (!studyId) {
      throw new Error('答题响应中未找到学习ID')
    }

    this.log(`找到 ${questionList.length} 道题目，开始自动答题`)
    for (let i = 0; i < questionList.length; i++) {
      const question = questionList[i]
      const answer = findStudyAnswer(question?.question) ?? 1
      await this.executeGameCommand(
        'study_answer',
        {
          id: studyId,
          option: [answer],
          questionId: [question?.id],
        },
        `提交第${i + 1}题答案`,
        8000,
      )
      if (i < questionList.length - 1) {
        await sleep(300)
      }
    }

    await sleep(1500)
    for (let rewardId = 1; rewardId <= 10; rewardId++) {
      await this.executeOptionalGameCommand(
        'study_claimreward',
        { rewardId },
        `领取答题奖励${rewardId}`,
        5000,
      )
      await sleep(200)
    }
    this.log('一键答题完成', 'success')
  }

  async switchToFormationIfNeeded(targetFormation, formationName) {
    try {
      this.log(`检查${formationName}配置...`)
      const teamInfo = await this.executeGameCommand('presetteam_getinfo', {}, '获取阵容信息')
      const currentFormation = teamInfo?.presetTeamInfo?.useTeamId
      if (currentFormation === targetFormation) {
        this.log(`当前已是${formationName}${targetFormation}，无需切换`, 'success')
        return false
      }
      await this.executeGameCommand('presetteam_saveteam', { teamId: targetFormation }, `切换到${formationName}${targetFormation}`)
      return true
    } catch (error) {
      this.log(`阵容检查失败，尝试强制切换: ${error.message}`, 'warning')
      try {
        await this.executeGameCommand('presetteam_saveteam', { teamId: targetFormation }, `强制切换到${formationName}${targetFormation}`)
        return true
      } catch (fallbackError) {
        this.log(`强制切换也失败: ${fallbackError.message}`, 'error')
        throw fallbackError
      }
    }
  }

  /**
   * 日常任务（全量）
   */
  async startBatch(callbacks = {}) {
    return this.run(callbacks)
  }

  /**
   * 一键爬塔
   */
  async climbTower(callbacks = {}) {
    this.callbacks = callbacks
    const settings = this.settings

    this.log('=== 开始一键爬塔 ===')

    // 获取阵容信息
    let currentFormation = null
    let switched = false
    try {
      const teamInfo = await this.wsClient.sendWithPromise('presetteam_getinfo', {}, 5000)
      currentFormation = teamInfo?.presetTeamInfo?.useTeamId
      if (currentFormation !== settings.towerFormation) {
        await this.wsClient.sendWithPromise('presetteam_saveteam', { teamId: settings.towerFormation }, 5000)
        switched = true
        this.log(`切换到爬塔阵容${settings.towerFormation}`, 'info')
      } else {
        this.log(`当前已是阵容${settings.towerFormation}，无需切换`, 'info')
      }
    } catch (e) {
      this.log(`阵容切换失败: ${e.message}`, 'warning')
    }

    // 获取初始体力
    await this.wsClient.sendWithPromise('tower_getinfo', {}, 5000).catch(() => {})
    let roleInfo = await this.wsClient.sendWithPromise('role_getroleinfo', {}, 10000)
    let energy = roleInfo?.role?.tower?.energy || 0
    this.log(`初始体力: ${energy}`)

    let count = 0
    const MAX_CLIMB = 100
    let consecutiveFailures = 0

    while (energy > 0 && count < MAX_CLIMB) {
      try {
        await this.wsClient.sendWithPromise('fight_starttower', {}, 5000)
        count++
        consecutiveFailures = 0
        this.log(`爬塔第 ${count} 次`)
        await sleep(1000)

        if (count % 5 === 0) {
          try {
            roleInfo = await this.wsClient.sendWithPromise('role_getroleinfo', {}, 10000)
            energy = roleInfo?.role?.tower?.energy || 0
          } catch (e) { energy-- }
        } else {
          energy--
        }
      } catch (err) {
        if (err.message && err.message.includes('200400')) {
          this.log('操作过快，等待5秒...', 'warning')
          await sleep(5000)
          continue
        }
        if (err.message && err.message.includes('1500040')) {
          this.log('上座塔奖励未领取，尝试领取...', 'warning')
          try {
            const towerId = roleInfo?.role?.tower?.id
            if (towerId !== undefined) {
              const rewardFloor = Math.floor(towerId / 10)
              if (rewardFloor > 0) {
                await this.wsClient.sendWithPromise('tower_claimreward', { rewardId: rewardFloor }, 5000).catch(() => {})
              }
            }
          } catch (e) {}
          await sleep(3000)
          try {
            roleInfo = await this.wsClient.sendWithPromise('role_getroleinfo', {}, 10000)
            energy = roleInfo?.role?.tower?.energy || 0
          } catch (e) {}
          consecutiveFailures = 0
          continue
        }
        consecutiveFailures++
        this.log(`战斗出错: ${err.message} (重试 ${consecutiveFailures}/3)`, 'warning')
        if (consecutiveFailures >= 3) {
          this.log('连续失败次数过多，停止爬塔', 'error')
          break
        }
        await sleep(2000)
        try {
          roleInfo = await this.wsClient.sendWithPromise('role_getroleinfo', {}, 10000)
          energy = roleInfo?.role?.tower?.energy || 0
        } catch (e) {}
      }
    }

    // 还原阵容
    if (switched && currentFormation) {
      await this.wsClient.sendWithPromise('presetteam_saveteam', { teamId: currentFormation }, 5000).catch(() => {})
      this.log(`阵容已还原为${currentFormation}`)
    }

    this.log(`=== 爬塔结束，共 ${count} 次 ===`, 'success')
  }

  /**
   * 按任务名分发执行
   */
  async runByName(taskName, callbacks = {}) {
    switch (taskName) {
      case 'startBatch': return this.run(callbacks)
      case 'climbTower': return this.climbTower(callbacks)
      case 'batchUseAndMergeItems': {
        this.callbacks = callbacks
        const send = (cmd, params = { actType: 1 }, timeout = 5000) =>
          this.wsClient.sendWithPromise(cmd, params, timeout)
        try {
          await this.restoreSession(this.wsClient)
          const { totalUsed, mergeRounds } = await runMergeTask(send, (text, type) => this.log(text, type), true)
          this.log(`怪异塔完成，使用钥匙 ${totalUsed} 个，合成 ${mergeRounds} 轮`, 'success')
        } catch (error) {
          if (towerErrorCode(error) !== 200160) throw error
          this.log('怪异塔未开启，已跳过', 'info')
        }
        return
      }
      default:
        throw new Error(`未知任务: ${taskName}`)
    }
  }

  async run(callbacks = {}) {
    this.callbacks = callbacks
    const logs = []
    const origOnLog = callbacks.onLog
    this.callbacks.onLog = (entry) => {
      logs.push(entry)
      if (origOnLog) origOnLog(entry)
    }

    this.log('正在获取角色信息...')
    let roleInfoResp
    try {
      roleInfoResp = await this.wsClient.sendWithPromise('role_getroleinfo', {}, 10000)
      this.log('角色信息获取成功', 'success')
    } catch (error) {
      this.log(`获取角色信息失败: ${error.message}`, 'error')
      throw error
    }

    try {
      const battleResp = await this.wsClient.sendWithPromise('fight_startlevel', {}, 8000)
      const version = battleResp?.battleData?.version
      if (version !== undefined && version !== null) {
        this.battleVersion = version
        this.log(`battleVersion 已同步: ${version}`)
      } else {
        this.log('未获取到 battleVersion，部分战斗指令可能失败', 'warning')
      }
    } catch (error) {
      this.log(`获取 battleVersion 失败: ${error.message}`, 'warning')
    }

    // 同步 randomSeed（必须在 role_getroleinfo 之后发送，否则后续命令返回 200020）
    try {
      const stats = roleInfoResp?.role?.statistics ?? roleInfoResp?.role?.statisticsTime ?? {}
      const lastLoginTime = stats['last:login:time'] ?? stats['lastLoginTime'] ?? stats['last_login_time']
      if (lastLoginTime) {
        const seed = generateRandomSeed(Number(lastLoginTime))
        await this.wsClient.sendWithPromise('system_custom', { key: 'randomSeed', value: seed }, 5000).catch(() => {})
        this.log(`randomSeed 已同步: ${seed}`)
      }
    } catch (e) { /* 忽略，不影响主流程 */ }
    await sleep(this.settings.commandDelay)

    const roleData = roleInfoResp?.role
    if (!roleData) throw new Error('角色数据不存在')

    this.log('开始执行每日任务')

    let originalFormation = null
    try {
      const teamInfo = await this.executeGameCommand('presetteam_getinfo', {}, '获取当前阵容信息')
      originalFormation = teamInfo?.presetTeamInfo?.useTeamId
    } catch (error) {
      this.log(`读取当前阵容失败: ${error.message}`, 'warning')
    }

    const completedTasks = roleData.dailyTask?.complete ?? {}
    const isTaskCompleted = (taskId) => isTaskMarkedCompleted(completedTasks, taskId)
    const statistics = roleData.statistics ?? {}
    const statisticsTime = roleData.statisticsTime ?? {}
    const settings = this.settings

    const taskList = []
    addEventAppointment(taskList, settings,
      (cmd, params) => this.wsClient.sendWithPromise(cmd, params, 8000),
      (text, type) => this.log(text, type),
    )

    // 答题固定纳入每日任务流程，不需要额外勾选
    taskList.push({
      name: '一键答题',
      execute: () => this.runStudy(roleData),
    })

    // 1. 基础任务
    if (!isTaskCompleted(2)) {
      taskList.push({ name: '分享一次游戏', execute: () => this.executeGameCommand('system_mysharecallback', { isSkipShareCard: true, type: 2 }, '分享游戏') })
    }
    if (!isTaskCompleted(3)) {
      taskList.push({ name: '赠送好友金币', execute: () => this.executeGameCommand('friend_batch', {}, '赠送好友金币') })
    }
    if (!isTaskCompleted(4)) {
      taskList.push({ name: '免费招募', execute: () => this.executeGameCommand('hero_recruit', { recruitType: 3, recruitNumber: 1 }, '免费招募') })
      if (settings.payRecruit) {
        taskList.push({ name: '付费招募', execute: () => this.executeGameCommand('hero_recruit', { recruitType: 1, recruitNumber: 1 }, '付费招募') })
      }
    }
    if (!isTaskCompleted(6) && isTodayAvailable(statisticsTime['buy:gold'])) {
      for (let i = 0; i < 3; i++) {
        taskList.push({ name: `免费点金 ${i + 1}/3`, execute: () => this.executeGameCommand('system_buygold', { buyNum: 1 }, `免费点金 ${i + 1}`) })
      }
    }
    if (!isTaskCompleted(5) && settings.claimHangUp) {
      taskList.push({ name: '领取挂机奖励', execute: () => this.executeGameCommand('system_claimhangupreward', {}, '领取挂机奖励') })
      for (let i = 0; i < 4; i++) {
        taskList.push({ name: `挂机加钟 ${i + 1}/4`, execute: () => this.executeGameCommand('system_mysharecallback', { isSkipShareCard: true, type: 2 }, `挂机加钟 ${i + 1}`) })
      }
    }
    if (!isTaskCompleted(7) && settings.openBox) {
      taskList.push({ name: '开启木质宝箱', execute: () => this.executeGameCommand('item_openbox', { itemId: 2001, number: 10 }, '开启木质宝箱10个') })
    }

    taskList.push({ name: '停止盐罐计时', execute: () => this.executeGameCommand('bottlehelper_stop', {}, '停止盐罐计时') })
    taskList.push({ name: '开始盐罐计时', execute: () => this.executeGameCommand('bottlehelper_start', {}, '开始盐罐计时') })

    if (!isTaskCompleted(14) && settings.claimBottle) {
      taskList.push({ name: '领取盐罐奖励', execute: () => this.executeGameCommand('bottlehelper_claim', {}, '领取盐罐奖励') })
    }

    // 2. 竞技场
    if (!isTaskCompleted(13) && settings.arenaEnable) {
      taskList.push({
        name: '竞技场战斗',
        execute: async () => {
          if (!isArenaActivityOpen()) {
            this.log('当前时间不在竞技场开放时间内（06:00-21:59），跳过', 'warning')
            return
          }

          let latestRoleInfo = roleData
          try {
            const roleInfoResp = await this.executeGameCommand('role_getroleinfo', {}, '刷新竞技场前角色信息', 10000)
            latestRoleInfo = roleInfoResp?.role || latestRoleInfo
          } catch (error) {
            this.log(`刷新竞技场前角色信息失败，将继续尝试: ${error.message}`, 'warning')
          }

          const arenaTicketCount = getItemQuantity(latestRoleInfo?.items, 1007)
          this.log(`当前竞技场门票: ${arenaTicketCount}`)
          if (arenaTicketCount <= 0) {
            this.log('竞技场门票不足，跳过竞技场战斗', 'warning')
            return
          }

          await this.switchToFormationIfNeeded(settings.arenaFormation, '竞技场阵容')
          await this.executeGameCommand('arena_startarea', {}, '开始竞技场')

          const fightCount = Math.min(3, arenaTicketCount)
          for (let i = 1; i <= fightCount; i++) {
            try {
              const targets = await this.executeGameCommand('arena_getareatarget', {}, `获取竞技场目标${i}`)
              const targetId = pickArenaTargetId(targets)
              if (targetId) {
                await this.executeGameCommand('fight_startareaarena', { targetId }, `竞技场战斗${i}`, 10000)
              } else {
                this.log(`竞技场战斗${i}未找到有效目标: ${JSON.stringify(targets)}`, 'warning')
                break
              }
            } catch (err) {
              this.log(`竞技场战斗${i}失败: ${err.message}`, 'error')
              break
            }
            await sleep(1000)
          }
        },
      })
    } else if (!settings.arenaEnable) {
      this.log('配置已关闭竞技场任务，跳过', 'warning')
    } else {
      this.log('今日竞技场日常已完成，跳过', 'info')
    }

    // 3. BOSS
    if (settings.bossTimes > 0) {
      let alreadyLegionBoss = statistics['legion:boss'] ?? 0
      if (isTodayAvailable(statisticsTime['legion:boss'])) alreadyLegionBoss = 0
      const remainingLegionBoss = Math.max(settings.bossTimes - alreadyLegionBoss, 0)
      if (remainingLegionBoss > 0) {
        taskList.push({ name: '军团BOSS阵容检查', execute: () => this.switchToFormationIfNeeded(settings.bossFormation, 'BOSS阵容') })
        for (let i = 0; i < remainingLegionBoss; i++) {
          taskList.push({ name: `军团BOSS ${i + 1}/${remainingLegionBoss}`, execute: () => this.executeGameCommand('fight_startlegionboss', {}, `军团BOSS ${i + 1}`, 12000) })
        }
      }
    }

    const todayBossId = getTodayBossId()
    taskList.push({ name: '每日BOSS阵容检查', execute: () => this.switchToFormationIfNeeded(settings.bossFormation, 'BOSS阵容') })
    for (let i = 0; i < 3; i++) {
      taskList.push({ name: `每日BOSS ${i + 1}/3`, execute: () => this.executeGameCommand('fight_startboss', { bossId: todayBossId }, `每日BOSS ${i + 1}`, 12000) })
    }

    // 4. 固定奖励
    const fixedRewards = [
      { name: '福利签到', cmd: 'system_signinreward' },
      { name: '俱乐部', cmd: 'legion_signin' },
      { name: '领取每日礼包', cmd: 'discount_claimreward' },
      { name: '领取每日免费奖励', cmd: 'collection_claimfreereward' },
      { name: '领取免费礼包', cmd: 'card_claimreward' },
    ]
    extraCardRewards.forEach((reward) => {
      fixedRewards.push({
        name: `领取${reward.name}`,
        cmd: 'card_claimreward',
        params: { cardId: reward.cardId },
      })
    })
    if (settings.claimEmail) fixedRewards.push({ name: '领取邮件奖励', cmd: 'mail_claimallattachment' })
    fixedRewards.forEach((reward) => {
      taskList.push({
        name: reward.name,
        execute: () => this.executeOptionalGameCommand(reward.cmd, reward.params || {}, reward.name),
      })
    })

    taskList.push({ name: '开始领取珍宝阁礼包', execute: () => this.executeGameCommand('collection_goodslist', {}, '开始领取珍宝阁礼包') })
    taskList.push({ name: '领取珍宝阁免费礼包', execute: () => this.executeGameCommand('collection_claimfreereward', {}, '领取珍宝阁免费礼包') })

    // 5. 免费活动
    if (isTodayAvailable(statistics['artifact:normal:lottery:time'])) {
      for (let i = 0; i < 3; i++) {
        taskList.push({ name: `免费钓鱼 ${i + 1}/3`, execute: () => this.executeGameCommand('artifact_lottery', { lotteryNumber: 1, newFree: true, type: 1 }, `免费钓鱼 ${i + 1}`) })
      }
    }

    // 固定每日动作：免费扭蛋仅周二、周四、周六；功法残券每天领取。
    const dayOfWeek = shanghaiWeekday()
    if ([2, 4, 6].includes(dayOfWeek) && isTodayAvailable(statisticsTime['gacha:free'])) {
      taskList.push({ name: '免费扭蛋', execute: () => this.executeOptionalGameCommand('gacha_drawreward', { num: 1, isGroup: false }, '免费扭蛋') })
    }
    taskList.push({ name: '开始功法挂机', execute: () => this.executeOptionalGameCommand('legacy_beginhangup', {}, '开始功法挂机') })
    taskList.push({ name: '领取功法残券', execute: () => this.executeOptionalGameCommand('legacy_claimhangup', {}, '领取功法残券') })

    const kingdoms = ['魏国', '蜀国', '吴国', '群雄']
    for (let gid = 1; gid <= 4; gid++) {
      if (isTodayAvailable(statisticsTime[`genie:daily:free:${gid}`])) {
        taskList.push({ name: `${kingdoms[gid - 1]}灯神免费扫荡`, execute: () => this.executeGameCommand('genie_sweep', { genieId: gid }, `${kingdoms[gid - 1]}灯神免费扫荡`) })
      }
    }
    for (let i = 0; i < 3; i++) {
      taskList.push({ name: `领取免费扫荡卷 ${i + 1}/3`, execute: () => this.executeGameCommand('genie_buysweep', {}, `领取免费扫荡卷 ${i + 1}`) })
    }

    // 6. 黑市
    if (!isTaskCompleted(12) && settings.blackMarketPurchase) {
      taskList.push({ name: '黑市购买1次物品', execute: () => this.executeGameCommand('store_purchase', { goodsId: 1 }, '黑市购买1次物品') })
    }

    // 深海灯神
    const currentDayOfWeek = shanghaiWeekday()
    if (currentDayOfWeek === 1 && isTodayAvailable(statisticsTime['genie:daily:free:5'])) {
      taskList.push({ name: '深海灯神', execute: () => this.executeGameCommand('genie_sweep', { genieId: 5, sweepCnt: 1 }, '深海灯神') })
    }

    // 7. 任务奖励
    for (let taskId = 1; taskId <= 10; taskId++) {
      taskList.push({ name: `领取任务奖励${taskId}`, execute: () => this.executeGameCommand('task_claimdailypoint', { taskId }, `领取任务奖励${taskId}`, 5000) })
    }
    taskList.push({ name: '领取日常任务奖励', execute: () => this.executeGameCommand('task_claimdailyreward', {}, '领取日常任务奖励') })
    taskList.push({ name: '领取周常任务奖励', execute: () => this.executeGameCommand('task_claimweekreward', {}, '领取周常任务奖励') })
    taskList.push({ name: '领取通行证奖励', execute: () => this.executeGameCommand('activity_recyclewarorderrewardclaim', { actId: 1 }, '领取通行证奖励') })

    // 所有任务和奖励完成后，恢复执行前的原始阵容
    if (originalFormation) {
      taskList.push({ name: '阵容还原', execute: () => this.switchToFormationIfNeeded(originalFormation, '初始阵容') })
    }

    // 执行
    const totalTasks = taskList.length
    this.log(`共有 ${totalTasks} 个任务待执行`)

    for (let i = 0; i < taskList.length; i++) {
      const task = taskList[i]
      try {
        await task.execute()
        const progress = Math.floor(((i + 1) / totalTasks) * 100)
        if (this.callbacks?.onProgress) this.callbacks.onProgress(progress)
        await sleep(settings.taskDelay)
      } catch (error) {
        this.log(`任务执行失败: ${task.name} - ${error.message}`, 'error')
      }
    }

    if (this.callbacks?.onProgress) this.callbacks.onProgress(100)
    this.log('所有任务执行完成', 'success')
    return logs
  }
}
