import {
  listTasks,
  getTask,
  createTask,
  updateTask,
  deleteTask,
  toggleTask,
  getTaskLogs,
} from '../services/scheduledTaskService.js'
import { scheduler } from '../services/taskScheduler.js'

const allowedSelectedTasks = new Set(['startBatch', 'climbTower', 'batchUseAndMergeItems'])
const sanitizeSelectedTasks = (selectedTasks) => (Array.isArray(selectedTasks) ? selectedTasks.filter(task => allowedSelectedTasks.has(task)) : [])
const normalizeRunTimes = (value) => {
  const values = Array.isArray(value) ? value : (value ? [value] : [])
  return [...new Set(values.map(item => String(item).trim()))]
}
const validRunTimes = (value) => normalizeRunTimes(value).filter(item => /^([01]\d|2[0-3]):[0-5]\d$/.test(item))

export const listTasksHandler = (req, res) => {
  const tasks = listTasks(req.user.id).map(task => ({
    ...task,
    selectedTasks: sanitizeSelectedTasks(task.selectedTasks),
  }))
  res.json({ success: true, data: tasks })
}

export const createTaskHandler = (req, res) => {
  const { name, runType, runTimes, runTime, cronExpression, binIds, selectedTasks, taskSettings, enabled } = req.body
  if (!name || !runType || !binIds?.length) {
    return res.status(400).json({ success: false, message: '缺少必要参数: name, runType, binIds' })
  }
  const normalizedRunTimes = validRunTimes(runTimes ?? runTime)
  if (runType === 'daily' && normalizedRunTimes.length === 0) {
    return res.status(400).json({ success: false, message: 'daily 类型至少需要提供一个执行时间 (HH:mm)' })
  }
  if (runType === 'daily' && normalizedRunTimes.length !== normalizeRunTimes(runTimes ?? runTime).length) {
    return res.status(400).json({ success: false, message: '执行时间格式必须为 HH:mm' })
  }
  if (runType === 'cron' && !cronExpression) {
    return res.status(400).json({ success: false, message: 'cron 类型需要提供 cronExpression' })
  }

  const task = createTask(req.user.id, {
    name,
    runType,
    runTimes: normalizedRunTimes,
    cronExpression,
    binIds,
    selectedTasks: sanitizeSelectedTasks(selectedTasks),
    taskSettings,
    enabled,
  })
  scheduler.reload()
  res.status(201).json({ success: true, data: task })
}

export const updateTaskHandler = (req, res) => {
  const existing = getTask(req.user.id, req.params.id)
  if (!existing) return res.status(404).json({ success: false, message: '任务不存在' })
  const payload = {
    ...req.body,
    ...(req.body.selectedTasks !== undefined ? { selectedTasks: sanitizeSelectedTasks(req.body.selectedTasks) } : {}),
  }
  if (payload.runTimes !== undefined || payload.runTime !== undefined) {
    const source = payload.runTimes ?? payload.runTime
    const normalized = validRunTimes(source)
    const isDaily = payload.runType === 'daily' || (payload.runType === undefined && existing.runType === 'daily')
    if (isDaily && normalized.length === 0) return res.status(400).json({ success: false, message: '至少需要提供一个有效执行时间 (HH:mm)' })
    if (isDaily && normalized.length !== normalizeRunTimes(source).length) return res.status(400).json({ success: false, message: '执行时间格式必须为 HH:mm' })
    payload.runTimes = normalized
    delete payload.runTime
  }
  if (payload.runType === 'daily' && payload.runTimes === undefined && existing.runType !== 'daily') {
    return res.status(400).json({ success: false, message: '切换为 daily 类型时至少需要提供一个执行时间 (HH:mm)' })
  }
  const task = updateTask(req.user.id, req.params.id, payload)
  scheduler.reload()
  res.json({ success: true, data: task })
}

export const deleteTaskHandler = (req, res) => {
  const ok = deleteTask(req.user.id, req.params.id)
  if (!ok) return res.status(404).json({ success: false, message: '任务不存在' })
  scheduler.reload()
  res.json({ success: true })
}

export const toggleTaskHandler = (req, res) => {
  const task = toggleTask(req.user.id, req.params.id)
  if (!task) return res.status(404).json({ success: false, message: '任务不存在' })
  scheduler.reload()
  res.json({ success: true, data: task })
}

export const getTaskLogsHandler = (req, res) => {
  const task = getTask(req.user.id, req.params.id)
  if (!task) return res.status(404).json({ success: false, message: '任务不存在' })
  const limit = parseInt(req.query.limit) || 50
  const logs = getTaskLogs(req.params.id, limit)
  res.json({ success: true, data: logs })
}

export const runTaskNowHandler = async (req, res) => {
  const task = getTask(req.user.id, req.params.id)
  if (!task) return res.status(404).json({ success: false, message: '任务不存在' })

  // 异步执行，立即返回
  res.json({ success: true, message: '任务已触发，正在后台执行' })

  try {
    await scheduler.runTask(task)
  } catch (err) {
    console.error(`[RunNow] 任务 ${task.name} 执行失败:`, err)
  }
}
