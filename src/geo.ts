// 场景里的固定坐标:画布 320×280,左上角为原点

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

export const STAGE = { w: 320, h: 280 }

export const Geo = {
  keyboard: { x: 16, y: 198, w: 226, h: 62 } as Rect,
  mouse: { x: 270, y: 233 },
  leftRest: { x: 121, y: 190 },
  rightRest: { x: 179, y: 190 },
  /** 隐私模式 / 手柄:不落到具体键位,两只爪子在固定位置轮流轻拍 */
  leftTap: { x: 100, y: 222 },
  rightTap: { x: 172, y: 222 },
  leftShoulder: { x: 122, y: 160 },
  rightShoulder: { x: 178, y: 160 },
  /** 右爪去按鼠标时身子往右倾,肩膀跟着挪 */
  rightShoulderOnMouse: { x: 194, y: 168 },
  eyeLeft: { x: 128, y: 100 },
  eyeRight: { x: 172, y: 100 },
  /** 两眼中点,算视线方向用 */
  eyesCenter: { x: 150, y: 100 },
  /** 猫歪头、炸毛时绕着转的点(屁股) */
  pivot: { x: 150, y: 250 },
  /** 爪子按键时最多离开休息位多远 */
  pawReach: 46,
}

export const midX = (r: Rect) => r.x + r.w / 2
export const midY = (r: Rect) => r.y + r.h / 2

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
