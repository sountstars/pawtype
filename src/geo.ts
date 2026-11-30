// 场景里的固定坐标:画布 320×340,左上角为原点

export interface Point {
  x: number
  y: number
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export const STAGE = { w: 320, h: 340 }

export const Geo = {
  keyboard: { x: 48, y: 268, w: 252, h: 54 } as Rect,
  /** 鼠标在键盘左边,猫用左边那只爪子(画面左侧)握 */
  mouse: { x: 24, y: 290 },
  /** 爪子休息时并排立在身前,爪尖刚好碰到键盘上沿 */
  leftRest: { x: 126, y: 255 },
  rightRest: { x: 174, y: 255 },
  /** 隐私模式 / 手柄:不落到具体键位,两只爪子在固定位置轮流轻拍 */
  leftTap: { x: 116, y: 274 },
  rightTap: { x: 184, y: 274 },
  leftShoulder: { x: 128, y: 178 },
  rightShoulder: { x: 172, y: 178 },
  /** 左爪去按鼠标时从身体侧面伸出去 */
  leftShoulderOnMouse: { x: 112, y: 192 },
  /** 脑袋往下坐进身子里多少:脸、耳朵、帽子按「脑袋自己的坐标」画,再整体往下挪这么多 */
  headDrop: 40,
  /** 脑袋自己坐标里的两只眼睛 */
  eyeLeft: { x: 128, y: 72 },
  eyeRight: { x: 172, y: 72 },
  /** 两眼中点在画布上的位置,算视线方向用 */
  eyesCenter: { x: 150, y: 112 },
  /** 脖子(脑袋自己的坐标):歪头、点头绕着它转 */
  neck: { x: 150, y: 116 },
  /** 猫落座时缩放的基准点 */
  pivot: { x: 150, y: 266 },
  /** 侧身站着的猫脚下的地面 */
  ground: 264,
  /** 爪子按键时最多离开休息位多远:只拍键盘靠猫这一侧,腿不会伸成一根长棍 */
  pawReach: 20,
  /** 爪子按键时最多拍到键盘上沿往里多深 */
  pawDepth: 2,
}

export const midX = (r: Rect) => r.x + r.w / 2
export const midY = (r: Rect) => r.y + r.h / 2

/** 键盘画成近大远小:靠猫的那一排(上沿)比靠我们的一排窄 */
const FAR_ROW_SCALE = 0.9

/** 某个高度上键盘横向缩了多少 */
export function rowScale(y: number): number {
  const kb = Geo.keyboard
  const t = Math.min(1, Math.max(0, (y - kb.y) / kb.h))
  return FAR_ROW_SCALE + (1 - FAR_ROW_SCALE) * t
}

/** 键盘平面上的一点画到屏幕上的 x(爪子要按的位置、键帽飘起来的位置都得过这一道) */
export function projectX(x: number, y: number): number {
  const cx = midX(Geo.keyboard)
  return cx + (x - cx) * rowScale(y)
}

export type Platform = 'macos' | 'windows' | 'linux'

export interface KeyCell {
  /** 键名,和 Rust 端 device_query 的 Keycode 名一致;同一个位置可能对应多个名字 */
  keys: string[]
  rect: Rect
  accent: boolean
  legend: { mac: string; win: string } | null
}

type Spec = [keys: string[] | null, units: number, legend?: string | { mac: string; win: string }]

const keys = (names: string[], legends: string): Spec[] => names.map((n, i) => [[n], 1, legends[i]])

const ROWS: Spec[][] = [
  [
    ...keys(['Grave', 'Key1', 'Key2', 'Key3', 'Key4', 'Key5', 'Key6', 'Key7', 'Key8', 'Key9', 'Key0', 'Minus', 'Equal'], '`1234567890-='),
    [['Backspace'], 1.5, '⌫'],
  ],
  [
    [['Tab'], 1.5, '⇥'],
    ...keys(['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P', 'LeftBracket', 'RightBracket', 'BackSlash'], 'QWERTYUIOP[]\\'),
  ],
  [
    [['CapsLock'], 1.75, '⇪'],
    ...keys(['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', 'Semicolon', 'Apostrophe'], "ASDFGHJKL;'"),
    [['Enter'], 1.75, '⏎'],
  ],
  [
    [['LShift'], 2.25, '⇧'],
    ...keys(['Z', 'X', 'C', 'V', 'B', 'N', 'M', 'Comma', 'Dot', 'Slash'], 'ZXCVBNM,./'),
    [['RShift'], 2.25, '⇧'],
  ],
  [
    [null, 1, 'fn'],
    [['LControl'], 1, { mac: '⌃', win: 'Ctrl' }],
    [['LOption', 'LMeta'], 1, { mac: '⌥', win: 'Win' }],
    [['Command', 'LAlt'], 1.25, { mac: '⌘', win: 'Alt' }],
    [['Space'], 5],
    [['RCommand', 'RAlt'], 1.25, { mac: '⌘', win: 'Alt' }],
    [['ROption', 'RControl', 'RMeta'], 1, { mac: '⌥', win: 'Ctrl' }],
    [['Left'], 1, '←'],
    [['Up', 'Down'], 1, '↑'],
    [['Right'], 1, '→'],
  ],
]

/** 不在迷你键盘上的键,借用相邻键的位置 */
const ALIAS: Record<string, string> = {
  Escape: 'Grave',
  Delete: 'Backspace',
  NumpadEnter: 'Enter',
  Home: 'Backspace',
  End: 'Enter',
  PageUp: 'Backspace',
  PageDown: 'Enter',
  Insert: 'Backspace',
}

function build(): KeyCell[] {
  const kb = Geo.keyboard
  const inner = { x: kb.x + 6, y: kb.y + 6, w: kb.w - 12, h: kb.h - 12 }
  const unit = inner.w / 14.5
  const rowHeight = inner.h / ROWS.length
  const gap = 1.3
  const cells: KeyCell[] = []
  ROWS.forEach((row, r) => {
    let x = inner.x
    for (const [names, units, legend] of row) {
      const w = unit * units
      cells.push({
        keys: names ?? [],
        rect: { x: x + gap / 2, y: inner.y + r * rowHeight + gap / 2, w: w - gap, h: rowHeight - gap },
        accent: !!names && (names[0] === 'Grave' || names[0] === 'Enter'),
        legend: legend === undefined ? null : typeof legend === 'string' ? { mac: legend, win: legend } : legend,
      })
      x += w
    }
  })
  return cells
}

export const KEY_CELLS = build()

const BY_KEY = new Map<string, Rect>()
for (const cell of KEY_CELLS) for (const k of cell.keys) BY_KEY.set(k, cell.rect)
const LETTERS = KEY_CELLS.filter((c) => c.keys.length && c.rect.w < 18).map((c) => c.rect)

const hash = (s: string) => [...s].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7)

export function rectForKey(key: string): Rect {
  const direct = BY_KEY.get(key) ?? BY_KEY.get(ALIAS[key] ?? '')
  if (direct) return direct
  // 功能键、小键盘等:按键名落到一个固定的字母键上,同一个键每次位置一致
  return LETTERS[hash(key) % LETTERS.length]
}

const SYMBOLS: Record<string, string> = {
  Grave: '`', Minus: '-', Equal: '=', LeftBracket: '[', RightBracket: ']', BackSlash: '\\',
  Semicolon: ';', Apostrophe: "'", Comma: ',', Dot: '.', Slash: '/',
  Space: '␣', Enter: '⏎', NumpadEnter: '⏎', Backspace: '⌫', Delete: '⌦', Tab: '⇥', Escape: 'esc', CapsLock: '⇪',
  Up: '↑', Down: '↓', Left: '←', Right: '→', Home: '↖', End: '↘', PageUp: '⇞', PageDown: '⇟', Insert: 'ins',
  LShift: '⇧', RShift: '⇧', NumpadAdd: '+', NumpadSubtract: '-', NumpadMultiply: '*', NumpadDivide: '/',
  NumpadEquals: '=', NumpadDecimal: '.',
}

const MODIFIERS: Record<string, { mac: string; win: string }> = {
  LControl: { mac: '⌃', win: 'Ctrl' }, RControl: { mac: '⌃', win: 'Ctrl' },
  LAlt: { mac: '⌥', win: 'Alt' }, RAlt: { mac: '⌥', win: 'Alt' },
  LOption: { mac: '⌥', win: 'Alt' }, ROption: { mac: '⌥', win: 'Alt' },
  Command: { mac: '⌘', win: 'Win' }, RCommand: { mac: '⌘', win: 'Win' },
  LMeta: { mac: '⌘', win: 'Win' }, RMeta: { mac: '⌘', win: 'Win' },
}

/** 键帽上飘的字 */
export function keyLabel(key: string, platform: Platform): string {
  if (SYMBOLS[key]) return SYMBOLS[key]
  if (MODIFIERS[key]) return platform === 'macos' ? MODIFIERS[key].mac : MODIFIERS[key].win
  if (/^Key\d$/.test(key)) return key.slice(3)
  if (/^Numpad\d$/.test(key)) return key.slice(6)
  if (/^[A-Z]$/.test(key) || /^F\d{1,2}$/.test(key)) return key
  return '•'
}
