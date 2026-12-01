// 桌上的猫:透明置顶小窗。接 Rust 发来的键鼠事件做动画,管菜单栏 / 托盘、右键菜单、换班、全屏躲藏
import { defaultWindowIcon } from '@tauri-apps/api/app'
import { invoke } from '@tauri-apps/api/core'
import { emitTo, listen } from '@tauri-apps/api/event'
import { CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu } from '@tauri-apps/api/menu'
import { TrayIcon } from '@tauri-apps/api/tray'
import { LogicalSize, PhysicalPosition, availableMonitors, getCurrentWindow, primaryMonitor, type Monitor } from '@tauri-apps/api/window'
import { WebviewWindow } from '@tauri-apps/api/webviewWindow'
import { AgentTracker, agentName, type AgentEvent } from '../agent'
import { BREEDS, HATS } from '../breeds'
import { Geo, STAGE, type Platform } from '../geo'
import { CatModel, SHIFT } from '../model'
import { drawScene } from '../scene'
import {
  AUTO_SHIFT, EVENTS, loadCount, loadSettings, saveCount, saveSettings, soundConfig, today, type Settings,
} from '../settings'

const win = getCurrentWindow()
const canvas = document.getElementById('stage') as HTMLCanvasElement
const ctx = canvas.getContext('2d')!
const POS_KEY = 'pawtype.position'

let settings = loadSettings()
const model = new CatModel(settings.breed)
let platform: Platform = 'macos'
let hiddenForFullscreen = false
let tray: TrayIcon | null = null
let monitors: Monitor[] = []
let winPos = { x: 0, y: 0 }
let scaleFactor = 1
let lastShiftAt = performance.now()
let nextBlink = performance.now() + 3000
let nextIdleAt = performance.now() + 6000
let countDay = today()
const agents = new AgentTracker()
/** 上一次为「等你确认」喵的时间:一直没人理的话隔一阵再提醒一次 */
let lastWaitingAlert = -Infinity
let savedCount = 0

// ---------- 画面 ----------

/** 待机时(只有呼吸、摆尾巴)两帧之间隔多久:约 24 帧 / 秒,够顺又省电 */
const IDLE_FRAME_MS = 42

let frame = 0
let idleTimer = 0
const requestFrame = () => {
  if (!frame) frame = requestAnimationFrame(render)
}
function render() {
  frame = 0
  clearTimeout(idleTimer)
  idleTimer = 0
  const now = performance.now()
  const dpr = window.devicePixelRatio || 1
  ctx.setTransform(dpr * settings.scale, 0, 0, dpr * settings.scale, 0, 0)
  drawScene(ctx, model, now)
  // 有动静全速刷新;没动静时降到待机帧率;关了待机动画或猫躲起来了就彻底停
  if (model.animating(now)) requestFrame()
  else if (settings.idleMotion && !hiddenForFullscreen) idleTimer = window.setTimeout(requestFrame, IDLE_FRAME_MS)
}
model.onPoke = requestFrame

function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1
  const w = STAGE.w * settings.scale
  const h = STAGE.h * settings.scale
  canvas.style.width = `${w}px`
  canvas.style.height = `${h}px`
  canvas.width = Math.round(w * dpr)
  canvas.height = Math.round(h * dpr)
  model.poke(performance.now() + 50)
}

async function applyScale() {
  const old = { w: canvas.clientWidth || STAGE.w, h: canvas.clientHeight || STAGE.h }
  const w = STAGE.w * settings.scale
  const h = STAGE.h * settings.scale
  resizeCanvas()
  await win.setSize(new LogicalSize(w, h))
  // 以右下角为锚缩放,猫不会跳出屏幕边
  const dx = Math.round((old.w - w) * scaleFactor)
  const dy = Math.round((old.h - h) * scaleFactor)
  if (dx || dy) await win.setPosition(new PhysicalPosition(winPos.x + dx, winPos.y + dy))
}

// ---------- 设置生效 ----------

const muted = () => settings.privacy || settings.paused || hiddenForFullscreen

function pushSound() {
  invoke('set_sound_config', { config: soundConfig(settings, muted()) }).catch(() => {})
}

async function applySettings(next: Settings, from: 'local' | 'remote') {
  const prev = settings
  settings = next
  model.hat = next.hat
  model.privacy = next.privacy
  model.showLegends = next.showLegends
  model.showCounter = next.showCounter
  model.idleMotion = next.idleMotion
  if (prev.paused !== next.paused) {
    model.paused = next.paused
    model.say(next.paused ? 'Zzz…(同步已暂停)' : '醒啦,继续干活', 2000, performance.now())
  }
  if (prev.scale !== next.scale) await applyScale()
  if (prev.clickThrough !== next.clickThrough) {
    await win.setIgnoreCursorEvents(next.clickThrough)
    if (next.clickThrough) model.say('穿透模式:要拖我或换班,点菜单栏 / 托盘里的猫头', 3500, performance.now())
  }
  if (!next.hideInFullscreen && hiddenForFullscreen) await setHiddenForFullscreen(false)
  if (prev.agentAlerts && !next.agentAlerts) {
    agents.clear()
    model.setAgent(agents.summary(performance.now()), performance.now())
  }
  saveSettings(next)
  pushSound()
  model.poke(performance.now() + 50)
  await rebuildMenus()
  if (from === 'local') emitTo('settings', EVENTS.sync, { settings: next, count: model.counter }).catch(() => {})
}

const update = (patch: Partial<Settings>) => applySettings({ ...settings, ...patch }, 'local')

// ---------- 换班 ----------

function pickBreed(index: number) {
  if (index < 0 || index >= BREEDS.length || index === model.breedIndex || model.shift) return
  const now = performance.now()
  lastShiftAt = now
  if (!settings.shiftAnimation || hiddenForFullscreen) {
    model.setBreed(index, now)
    update({ breed: index })
    return
  }
  model.startShift(index, now)
  setTimeout(() => invoke('play_sound', { kind: 'voice' }).catch(() => {}), SHIFT.enterEnd)
  setTimeout(() => {
    model.finishShift()
    update({ breed: model.breedIndex })
  }, SHIFT.total)
}

const shiftNow = () => {
  if (!model.shift) pickBreed(model.nextBreedIndex())
}

// ---------- 窗口 ----------

async function openSettings() {
  const existing = await WebviewWindow.getByLabel('settings')
  if (existing) {
    await existing.unminimize()
    await existing.show()
    await existing.setFocus()
    return
  }
  new WebviewWindow('settings', {
    url: 'settings.html',
    title: 'PawType 设置',
    width: 600,
    height: 680,
    minWidth: 520,
    minHeight: 520,
    center: true,
    resizable: true,
    focus: true,
  })
}

async function setHiddenForFullscreen(hidden: boolean) {
  if (hidden === hiddenForFullscreen) return
  hiddenForFullscreen = hidden
  if (hidden) await win.hide()
  else await win.show()
  pushSound()
  // 躲起来时画面停了,回来要重新开始刷新
  if (!hidden) model.poke(performance.now() + 50)
}

async function placeWindow() {
  let saved: { x: number; y: number } | null = null
  try {
    saved = JSON.parse(localStorage.getItem(POS_KEY) ?? 'null')
  } catch {
    saved = null
  }
  monitors = await availableMonitors()
  const size = { w: STAGE.w * settings.scale * scaleFactor, h: STAGE.h * settings.scale * scaleFactor }
  // 上次的位置已经不在任何屏幕上(拔了外接屏):放回主屏右下角
  const visible =
    saved &&
    monitors.some(
      (m) =>
        saved!.x + size.w > m.position.x + 40 &&
        saved!.x < m.position.x + m.size.width - 40 &&
        saved!.y + size.h > m.position.y + 40 &&
        saved!.y < m.position.y + m.size.height - 40,
    )
  if (saved && visible) {
    await win.setPosition(new PhysicalPosition(saved.x, saved.y))
  } else {
    const m = (await primaryMonitor()) ?? monitors[0]
    if (m) {
      const area = m.workArea ?? { position: m.position, size: m.size }
      await win.setPosition(
        new PhysicalPosition(
          Math.round(area.position.x + area.size.width - size.w - 24 * m.scaleFactor),
          Math.round(area.position.y + area.size.height - size.h - 8 * m.scaleFactor),
        ),
      )
    }
  }
  const pos = await win.outerPosition()
  winPos = { x: pos.x, y: pos.y }
}

let savePosTimer = 0
win.onMoved(({ payload }) => {
  winPos = { x: payload.x, y: payload.y }
  clearTimeout(savePosTimer)
  savePosTimer = window.setTimeout(() => {
    try {
      localStorage.setItem(POS_KEY, JSON.stringify(winPos))
    } catch {
      // 不记住位置而已
    }
  }, 400)
})
win.onScaleChanged(({ payload }) => {
  scaleFactor = payload.scaleFactor
  resizeCanvas()
})

// 按住猫拖动;双击换班;右键出菜单
canvas.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return
  if (e.detail >= 2) shiftNow()
  else win.startDragging().catch(() => {})
})
canvas.addEventListener('contextmenu', async (e) => {
  e.preventDefault()
  const menu = await buildMenu()
  await menu.popup()
})

// ---------- 键鼠 ----------

/** mac 上 Rust 给的光标是逻辑坐标(点),Windows 上是物理像素;统一换成物理像素 */
const toPhysical = (p: { x: number; y: number }) => (platform === 'macos' ? { x: p.x * scaleFactor, y: p.y * scaleFactor } : p)

function onMouseMove(raw: { x: number; y: number }) {
  if (settings.paused || hiddenForFullscreen) return
  const cursor = toPhysical(raw)
  const m =
    monitors.find(
      (m) =>
        cursor.x >= m.position.x && cursor.x < m.position.x + m.size.width &&
        cursor.y >= m.position.y && cursor.y < m.position.y + m.size.height,
    ) ?? monitors[0]
  let offset = { x: 0, y: 0 }
  if (m && m.size.width > 0 && m.size.height > 0) {
    const fx = (cursor.x - m.position.x) / m.size.width - 0.5
    const fy = (cursor.y - m.position.y) / m.size.height - 0.5
    offset = { x: fx * 16, y: fy * 10 }
  }
  const unit = settings.scale * scaleFactor
  const eyes = { x: winPos.x + Geo.eyesCenter.x * unit, y: winPos.y + Geo.eyesCenter.y * unit }
  const dx = cursor.x - eyes.x
  const dy = cursor.y - eyes.y
  const dist = Math.max(1, Math.hypot(dx, dy))
  const strength = Math.min(1, dist / (160 * scaleFactor))
  model.mouseMoved(offset, { x: (dx / dist) * strength, y: (dy / dist) * strength }, performance.now())
}

async function listenInput() {
  await listen<{ key: string; down: boolean }>('key', ({ payload }) => {
    if (!payload.down || settings.paused || hiddenForFullscreen) return
    model.keyDown(payload.key, performance.now())
  })
  await listen<{ x: number; y: number }>('mouse-move', ({ payload }) => onMouseMove(payload))
  await listen('mouse-down', () => {
    if (settings.paused || hiddenForFullscreen) return
    model.mouseDown(performance.now())
  })
  await listen<{ button: string }>('pad', ({ payload }) => {
    if (!settings.gamepad || settings.paused || hiddenForFullscreen) return
    model.tap(settings.privacy ? null : payload.button, performance.now())
    if (!settings.privacy) invoke('play_sound', { kind: 'key' }).catch(() => {})
  })
  await listen('input-ready', () => {
    if (platform === 'macos') model.say('听到啦,开工～', 2000, performance.now())
  })
  await listen('open-settings', () => openSettings())
  await listen<AgentEvent>('agent', ({ payload }) => onAgentEvent(payload))
  await listen<Settings>(EVENTS.changed, ({ payload }) => applySettings({ ...settings, ...payload }, 'remote'))
  await listen<number>(EVENTS.pickBreed, ({ payload }) => pickBreed(payload))
  await listen(EVENTS.shiftNow, () => shiftNow())
}

// ---------- AI 编程助手 ----------

/** 等确认一直没人理时,隔多久再提醒一次 */
const WAITING_REMIND_MS = 60_000

function meow() {
  if (settings.agentSound && !hiddenForFullscreen) invoke('play_sound', { kind: 'meow' }).catch(() => {})
}

function alertWaiting(now: number) {
  lastWaitingAlert = now
  const a = model.agent
  const detail = a.detail && !settings.privacy ? `:${a.detail}` : ''
  model.say(`${agentName(a.source)} 在等你确认${detail}`, 4000, now)
  meow()
}

function onAgentEvent(e: AgentEvent) {
  if (!settings.agentAlerts) return
  const now = performance.now()
  const change = agents.update(e, now)
  model.setAgent(agents.summary(now), now)
  if (change === 'waiting') alertWaiting(now)
  if (change === 'done') {
    model.agentDone(now)
    // 别的会话还在等你确认时,不用「干完啦」盖掉那条提醒
    if (model.agent.state !== 'waiting') {
      model.say(`${agentName(e.source)} 干完啦 ✓`, 2500, now)
      meow()
    }
  }
}

// ---------- 菜单 ----------

async function buildMenu(): Promise<Menu> {
  const check = (text: string, checked: boolean, action: () => void) => CheckMenuItem.new({ text, checked, action })
  const breeds = await Submenu.new({
    text: '选猫上岗',
    items: await Promise.all(BREEDS.map((b, i) => check(b.name, i === model.breedIndex, () => pickBreed(i)))),
  })
  const hats = await Submenu.new({
    text: '帽子',
    items: await Promise.all(HATS.map((name, i) => check(name, i === settings.hat, () => update({ hat: i })))),
  })
  const autoShift = await Submenu.new({
    text: '自动换班',
    items: await Promise.all(
      AUTO_SHIFT.map((o) => check(o.label, o.minutes === settings.autoShiftMinutes, () => update({ autoShiftMinutes: o.minutes }))),
    ),
  })
  const sep = () => PredefinedMenuItem.new({ item: 'Separator' })
  const items = [
    await MenuItem.new({ text: `今日已敲 ${model.counter.toLocaleString('en-US')} 下`, enabled: false }),
    await sep(),
    await MenuItem.new({ text: '猫猫换班', action: shiftNow }),
    breeds,
    autoShift,
    hats,
    await sep(),
    await check('暂停同步', settings.paused, () => update({ paused: !settings.paused })),
    await check('隐私模式', settings.privacy, () => update({ privacy: !settings.privacy })),
    await check('AI 助手提醒', settings.agentAlerts, () => update({ agentAlerts: !settings.agentAlerts })),
    await check('键盘音效', settings.keySound, () => update({ keySound: !settings.keySound })),
    await check('鼠标音效', settings.mouseSound, () => update({ mouseSound: !settings.mouseSound })),
    await check('鼠标穿透(不挡点击)', settings.clickThrough, () => update({ clickThrough: !settings.clickThrough })),
    await sep(),
    await MenuItem.new({ text: '设置…', accelerator: 'CmdOrCtrl+,', action: () => openSettings() }),
    await MenuItem.new({ text: '退出 PawType', action: () => win.destroy() }),
  ]
  return Menu.new({ items })
}

let menuCount = -1
async function rebuildMenus() {
  if (!tray) return
  menuCount = model.counter
  await tray.setMenu(await buildMenu())
}

async function createTray() {
  tray = await TrayIcon.new({
    id: 'pawtype',
    icon: (await defaultWindowIcon()) ?? undefined,
    tooltip: 'PawType 猫猫打字员',
    menu: await buildMenu(),
    showMenuOnLeftClick: true,
  })
}

// ---------- 定时 ----------

async function checkPermission() {
  if (platform !== 'macos') return
  const ok = await invoke<boolean>('input_permission', { prompt: false })
  if (ok) return
  model.say('到 系统设置→隐私与安全性→辅助功能 打开「PawType」,我就能听到键盘啦', 9000, performance.now())
  await invoke('input_permission', { prompt: true })
}

let lastFullscreenCheck = 0
async function tick() {
  const now = performance.now()
  if (now >= nextBlink) {
    if (!settings.paused) model.blink(now)
    nextBlink = now + 2500 + Math.random() * 3500
  }
  if (now >= nextIdleAt) {
    if (!hiddenForFullscreen) model.idleAct(now)
    nextIdleAt = now + 5000 + Math.random() * 9000
  }
  // 助手的会话太久没消息就当它停了;一直等确认没人理,每分钟再喵一次
  if (model.agent.state !== 'idle') {
    model.setAgent(agents.summary(now), now)
    if (model.agent.state === 'waiting' && now - lastWaitingAlert >= WAITING_REMIND_MS) alertWaiting(now)
  }
  const minutes = settings.autoShiftMinutes
  if (minutes > 0 && !model.shift && !settings.paused && !hiddenForFullscreen && now - lastShiftAt >= minutes * 60_000) {
    shiftNow()
  }
  if (now - lastFullscreenCheck >= 1500) {
    lastFullscreenCheck = now
    const full = settings.hideInFullscreen && (await invoke<boolean>('fullscreen_media_active').catch(() => false))
    await setHiddenForFullscreen(full)
  }
  // 跨天清零;计数变了每秒落盘一次,并同步给设置窗口和菜单
  if (today() !== countDay) {
    countDay = today()
    model.counter = 0
  }
  if (model.counter !== savedCount) {
    savedCount = model.counter
    saveCount(model.counter)
    emitTo('settings', EVENTS.sync, { settings, count: model.counter }).catch(() => {})
    if (Math.abs(model.counter - menuCount) >= 10 || model.counter < menuCount) await rebuildMenus()
  }
}

// ---------- 启动 ----------

async function main() {
  platform = await invoke<Platform>('platform_name').catch(() => 'macos' as Platform)
  model.platform = platform
  scaleFactor = await win.scaleFactor()
  model.counter = loadCount()
  savedCount = model.counter
  model.hat = settings.hat
  model.privacy = settings.privacy
  model.paused = settings.paused
  model.showLegends = settings.showLegends
  model.showCounter = settings.showCounter
  model.idleMotion = settings.idleMotion
  resizeCanvas()
  await win.setSize(new LogicalSize(STAGE.w * settings.scale, STAGE.h * settings.scale))
  await placeWindow()
  await win.show()
  await win.setVisibleOnAllWorkspaces(true).catch(() => {})
  pushSound()
  await listenInput()
  await createTray()
  model.say(settings.paused ? 'Zzz…(同步已暂停)' : `喵～ ${model.breed.name}来上班了`, 2500, performance.now())
  await checkPermission()
  setInterval(() => {
    tick().catch(() => {})
  }, 250)
  setInterval(async () => {
    monitors = await availableMonitors().catch(() => monitors)
  }, 10_000)
}

main()
