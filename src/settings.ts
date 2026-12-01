// 设置:存在 localStorage(两个窗口同源共享),窗口之间改动走 Tauri 事件同步

export interface Settings {
  breed: number
  hat: number
  scale: number
  shiftAnimation: boolean
  /** 待机动画:没人打字时猫也会呼吸、摆尾巴、做小动作 */
  idleMotion: boolean
  standoffVoice: boolean
  autoShiftMinutes: number
  paused: boolean
  privacy: boolean
  showLegends: boolean
  showCounter: boolean
  gamepad: boolean
  keySound: boolean
  keyVolume: number
  keyTimbre: number
  mouseSound: boolean
  mouseVolume: number
  mouseTimbre: number
  hideInFullscreen: boolean
  /** AI 编程助手提醒:Claude Code / Codex 干活时猫帮着敲,等确认时招手,干完了蹦一下 */
  agentAlerts: boolean
  /** 等确认 / 干完时喵一声 */
  agentSound: boolean
  /** 鼠标穿透只在本次运行有效:不存盘,重启后恢复可点,免得找不回猫 */
  clickThrough: boolean
}

export const DEFAULTS: Settings = {
  breed: 0,
  hat: 0,
  scale: 1,
  shiftAnimation: true,
  idleMotion: true,
  standoffVoice: true,
  autoShiftMinutes: 30,
  paused: false,
  privacy: false,
  showLegends: true,
  showCounter: false,
  gamepad: true,
  keySound: true,
  keyVolume: 0.6,
  keyTimbre: 0,
  mouseSound: true,
  mouseVolume: 0.5,
  mouseTimbre: 0,
  hideInFullscreen: true,
  agentAlerts: true,
  agentSound: true,
  clickThrough: false,
}

export const SCALE_MIN = 0.4
export const SCALE_MAX = 1.4
export const KEY_TIMBRES = ['MX Clear 段落轴', 'MX Blue 青轴', '红轴(线性,安静)']
export const MOUSE_TIMBRES = ['清脆点击', '游戏鼠标(厚重)']
export const AUTO_SHIFT = [
  { label: '关闭', minutes: 0 },
  { label: '每 15 分钟', minutes: 15 },
  { label: '每 30 分钟', minutes: 30 },
  { label: '每 60 分钟', minutes: 60 },
]

/** 跨窗口事件名 */
export const EVENTS = {
  /** 设置窗口 → 猫:设置改了 */
  changed: 'settings-changed',
  /** 猫 → 设置窗口:设置被菜单 / 换班改了,或今日计数变了 */
  sync: 'settings-sync',
  pickBreed: 'pick-breed',
  shiftNow: 'shift-now',
} as const

const KEY = 'pawtype.settings'
const COUNT_KEY = 'pawtype.count'

function storage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

const num = (v: unknown, d: number, min = -Infinity, max = Infinity) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d)

/** 读设置;字段缺失、类型不对、越界都回落到默认值 */
export function loadSettings(): Settings {
  let raw: Record<string, unknown> = {}
  try {
    raw = JSON.parse(storage()?.getItem(KEY) ?? '{}') ?? {}
  } catch {
    raw = {}
  }
  const d = DEFAULTS
  return {
    breed: Math.round(num(raw.breed, d.breed, 0, 99)),
    hat: Math.round(num(raw.hat, d.hat, 0, 99)),
    scale: num(raw.scale, d.scale, SCALE_MIN, SCALE_MAX),
    shiftAnimation: bool(raw.shiftAnimation, d.shiftAnimation),
    idleMotion: bool(raw.idleMotion, d.idleMotion),
    standoffVoice: bool(raw.standoffVoice, d.standoffVoice),
    autoShiftMinutes: Math.round(num(raw.autoShiftMinutes, d.autoShiftMinutes, 0, 24 * 60)),
    paused: bool(raw.paused, d.paused),
    privacy: bool(raw.privacy, d.privacy),
    showLegends: bool(raw.showLegends, d.showLegends),
    showCounter: bool(raw.showCounter, d.showCounter),
    gamepad: bool(raw.gamepad, d.gamepad),
    keySound: bool(raw.keySound, d.keySound),
    keyVolume: num(raw.keyVolume, d.keyVolume, 0, 1),
    keyTimbre: Math.round(num(raw.keyTimbre, d.keyTimbre, 0, KEY_TIMBRES.length - 1)),
    mouseSound: bool(raw.mouseSound, d.mouseSound),
    mouseVolume: num(raw.mouseVolume, d.mouseVolume, 0, 1),
    mouseTimbre: Math.round(num(raw.mouseTimbre, d.mouseTimbre, 0, MOUSE_TIMBRES.length - 1)),
    hideInFullscreen: bool(raw.hideInFullscreen, d.hideInFullscreen),
    agentAlerts: bool(raw.agentAlerts, d.agentAlerts),
    agentSound: bool(raw.agentSound, d.agentSound),
    clickThrough: false,
  }
}

export function saveSettings(s: Settings) {
  const { clickThrough: _, ...persisted } = s
  try {
    storage()?.setItem(KEY, JSON.stringify(persisted))
  } catch {
    // 存储不可用(隐私设置等):本次运行照常,只是不记住
  }
}

export const today = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** 今日敲击数:跨天自动从 0 开始 */
export function loadCount(): number {
  try {
    const { day, count } = JSON.parse(storage()?.getItem(COUNT_KEY) ?? '{}')
    return day === today() && typeof count === 'number' ? count : 0
  } catch {
    return 0
  }
}

export function saveCount(count: number) {
  try {
    storage()?.setItem(COUNT_KEY, JSON.stringify({ day: today(), count }))
  } catch {
    // 同上
  }
}

/** 推给 Rust 的音效配置 */
export function soundConfig(s: Settings, muted: boolean) {
  return {
    keyEnabled: s.keySound,
    keyVolume: s.keyVolume,
    keyTimbre: s.keyTimbre,
    mouseEnabled: s.mouseSound,
    mouseVolume: s.mouseVolume,
    mouseTimbre: s.mouseTimbre,
    voiceEnabled: s.standoffVoice,
    muted,
  }
}
