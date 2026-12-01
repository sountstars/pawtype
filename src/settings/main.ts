// 设置窗口:改动立刻推给桌上的猫;猫那边的改动(菜单、换班、计数)也同步回来
import { invoke } from '@tauri-apps/api/core'
import { emitTo, listen } from '@tauri-apps/api/event'
import { disable, enable, isEnabled } from '@tauri-apps/plugin-autostart'
import { BREEDS, HATS } from '../breeds'
import { drawPortrait } from '../scene'
import {
  AUTO_SHIFT, EVENTS, KEY_TIMBRES, MOUSE_TIMBRES, SCALE_MAX, SCALE_MIN, loadCount, loadSettings, type Settings,
} from '../settings'

let settings = loadSettings()
let count = loadCount()
const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T

// ---------- 小部件 ----------

type BoolKey = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings]
type NumKey = { [K in keyof Settings]: Settings[K] extends number ? K : never }[keyof Settings]

const binders: (() => void)[] = []

function push(patch: Partial<Settings>) {
  settings = { ...settings, ...patch }
  emitTo('main', EVENTS.changed, settings).catch(() => {})
  refresh()
}

function toggle(id: string, key: BoolKey) {
  const el = $<HTMLInputElement>(`#${id}`)
  el.addEventListener('change', () => push({ [key]: el.checked } as Partial<Settings>))
  binders.push(() => (el.checked = settings[key]))
}

function select(id: string, key: NumKey, options: { label: string; value: number }[]) {
  const el = $<HTMLSelectElement>(`#${id}`)
  el.innerHTML = options.map((o) => `<option value="${o.value}">${o.label}</option>`).join('')
  el.addEventListener('change', () => push({ [key]: Number(el.value) } as Partial<Settings>))
  binders.push(() => (el.value = String(settings[key])))
}

function slider(id: string, key: NumKey, format: (v: number) => string) {
  const el = $<HTMLInputElement>(`#${id}`)
  const out = $<HTMLOutputElement>(`#${id}-value`)
  el.addEventListener('input', () => {
    out.textContent = format(Number(el.value))
    push({ [key]: Number(el.value) } as Partial<Settings>)
  })
  binders.push(() => {
    el.value = String(settings[key])
    out.textContent = format(settings[key])
  })
}

// ---------- 品种 ----------

const grid = $<HTMLDivElement>('#breeds')
const portraits: { canvas: HTMLCanvasElement; card: HTMLButtonElement; index: number }[] = []
BREEDS.forEach((b, i) => {
  const card = document.createElement('button')
  card.className = 'breed'
  card.type = 'button'
  card.innerHTML = `<canvas width="220" height="172"></canvas><strong>${b.name}</strong><small>${b.intro}</small>`
  card.addEventListener('click', () => emitTo('main', EVENTS.pickBreed, i).catch(() => {}))
  grid.appendChild(card)
  portraits.push({ canvas: card.querySelector('canvas')!, card, index: i })
})

function drawPortraits() {
  for (const p of portraits) {
    const ctx = p.canvas.getContext('2d')
    if (ctx) drawPortrait(ctx, BREEDS[p.index], settings.hat, p.canvas.width, p.canvas.height)
    p.card.classList.toggle('selected', p.index === settings.breed)
  }
  const about = $<HTMLCanvasElement>('#about-cat')
  const ctx = about.getContext('2d')
  if (ctx) drawPortrait(ctx, BREEDS[settings.breed] ?? BREEDS[0], settings.hat, about.width, about.height)
}

// ---------- 页签 ----------

document.querySelectorAll<HTMLButtonElement>('.tabs button').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tabs button').forEach((t) => t.classList.toggle('active', t === tab))
    document.querySelectorAll<HTMLElement>('.page').forEach((p) => (p.hidden = p.id !== tab.dataset.page))
  })
})

// ---------- 绑定 ----------

$('#shift-now').addEventListener('click', () => emitTo('main', EVENTS.shiftNow).catch(() => {}))
toggle('idle-motion', 'idleMotion')
toggle('shift-animation', 'shiftAnimation')
toggle('standoff-voice', 'standoffVoice')
select('auto-shift', 'autoShiftMinutes', AUTO_SHIFT.map((o) => ({ label: o.label, value: o.minutes })))
select('hat', 'hat', HATS.map((label, value) => ({ label, value })))
slider('scale', 'scale', (v) => `${Math.round(v * 100)}%`)
$<HTMLInputElement>('#scale').min = String(SCALE_MIN)
$<HTMLInputElement>('#scale').max = String(SCALE_MAX)

toggle('paused', 'paused')
toggle('privacy', 'privacy')
toggle('legends', 'showLegends')
toggle('counter', 'showCounter')
toggle('gamepad', 'gamepad')
toggle('key-sound', 'keySound')
select('key-timbre', 'keyTimbre', KEY_TIMBRES.map((label, value) => ({ label, value })))
slider('key-volume', 'keyVolume', (v) => `${Math.round(v * 100)}`)
toggle('mouse-sound', 'mouseSound')
select('mouse-timbre', 'mouseTimbre', MOUSE_TIMBRES.map((label, value) => ({ label, value })))
slider('mouse-volume', 'mouseVolume', (v) => `${Math.round(v * 100)}`)
$('#preview-key').addEventListener('click', () => invoke('play_sound', { kind: 'preview-key' }).catch(() => {}))
$('#preview-mouse').addEventListener('click', () => invoke('play_sound', { kind: 'preview-mouse' }).catch(() => {}))

toggle('hide-fullscreen', 'hideInFullscreen')
toggle('agent-alerts', 'agentAlerts')
toggle('agent-sound', 'agentSound')
toggle('click-through', 'clickThrough')

const autostart = $<HTMLInputElement>('#autostart')
isEnabled()
  .then((on) => (autostart.checked = on))
  .catch(() => (autostart.disabled = true))
autostart.addEventListener('change', async () => {
  try {
    if (autostart.checked) await enable()
    else await disable()
  } catch {
    // 系统拒绝(比如企业管控):回到实际状态
  }
  autostart.checked = await isEnabled().catch(() => false)
})

async function refreshPermission() {
  const platform = await invoke<string>('platform_name').catch(() => 'macos')
  const row = $<HTMLElement>('#permission')
  if (platform !== 'macos') {
    row.hidden = true
    return
  }
  const ok = await invoke<boolean>('input_permission', { prompt: false }).catch(() => false)
  $('#permission-state').textContent = ok ? '✅ 键盘监听已授权' : '⚠️ 键盘监听未授权'
  $<HTMLButtonElement>('#permission-open').hidden = ok
}
$('#permission-open').addEventListener('click', () => invoke('open_input_settings').catch(() => {}))

// ---------- AI 编程助手 ----------

interface HookStatus {
  listening: boolean
  port: number
  claudeInstalled: boolean
  claudeSettings: string
  codexNotify: string
}

async function refreshAgent() {
  const s = await invoke<HookStatus>('agent_hook_status').catch(() => null)
  if (!s) return
  $('#agent-listening').textContent = s.listening ? '' : `⚠️ 本机端口 ${s.port} 被别的程序占用了,收不到助手的状态。关掉占用它的程序后重开 PawType。`
  $('#agent-claude-state').textContent = s.claudeInstalled ? '✅ 已接入' : '还没接入'
  $<HTMLButtonElement>('#agent-install').textContent = s.claudeInstalled ? '重新接入' : '一键接入'
  $<HTMLButtonElement>('#agent-uninstall').disabled = !s.claudeInstalled
  $('#agent-claude-path').textContent = s.claudeSettings || '~/.claude/settings.json'
  $('#agent-codex').textContent = s.codexNotify
}

async function runHook(command: 'agent_hook_install' | 'agent_hook_uninstall') {
  const error = $('#agent-error')
  error.textContent = ''
  try {
    await invoke(command)
  } catch (e) {
    error.textContent = `没改成:${String(e)}`
  }
  await refreshAgent()
}
$('#agent-install').addEventListener('click', () => runHook('agent_hook_install'))
$('#agent-uninstall').addEventListener('click', () => runHook('agent_hook_uninstall'))
$('#agent-codex-copy').addEventListener('click', async () => {
  const button = $<HTMLButtonElement>('#agent-codex-copy')
  try {
    await navigator.clipboard.writeText($('#agent-codex').textContent ?? '')
    button.textContent = '已复制'
  } catch {
    // 剪贴板不可用时把文字选中,方便手动复制
    const range = document.createRange()
    range.selectNodeContents($('#agent-codex'))
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    button.textContent = '已选中,按 ⌘C / Ctrl+C'
  }
  setTimeout(() => (button.textContent = '复制'), 2000)
})

function refresh() {
  binders.forEach((b) => b())
  $<HTMLInputElement>('#standoff-voice').disabled = !settings.shiftAnimation
  for (const [toggleId, ids] of [
    ['key-sound', ['key-timbre', 'key-volume', 'preview-key']],
    ['mouse-sound', ['mouse-timbre', 'mouse-volume', 'preview-mouse']],
    ['agent-alerts', ['agent-sound']],
  ] as const) {
    const on = $<HTMLInputElement>(`#${toggleId}`).checked
    ids.forEach((id) => ($<HTMLInputElement>(`#${id}`).disabled = !on))
  }
  $('#today').textContent = count.toLocaleString('en-US')
  drawPortraits()
}

listen<{ settings: Settings; count: number }>(EVENTS.sync, ({ payload }) => {
  settings = payload.settings
  count = payload.count
  refresh()
})

refresh()
refreshPermission()
refreshAgent()
setInterval(refreshPermission, 2000)
