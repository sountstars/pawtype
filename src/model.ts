import type { AgentSummary } from './agent'
import { breedAt, BREEDS, Hat, type Breed } from './breeds'
import { Geo, keyLabel, midX, midY, projectX, rectForKey, type Platform, type Point, type Rect } from './geo'

export interface Keycap {
  text: string
  origin: Point
  born: number
}

/**
 * 猫猫换班:新猫从左边走进来 → 旧猫发现、转身 → 两只猫弓背顶鼻子对峙 3 秒 → 旧猫走掉 → 新猫坐到键盘前。
 * 时间单位毫秒
 */
export interface Shift {
  from: number
  to: number
  start: number
}

export const SHIFT = {
  /** 旧猫发现来者、从坐姿转成侧身 */
  notice: 420,
  enterEnd: 1300,
  standoffEnd: 4300,
  exitEnd: 5300,
  total: 5900,
}

export interface Bubble {
  text: string
  start: number
  until: number
}

/** 没人打字时猫自己的小动作 */
export type IdleKind = 'yawn' | 'groom' | 'look' | 'tilt' | 'ear'

export interface Idle {
  kind: IdleKind
  start: number
  /** 朝哪边:-1 左,1 右 */
  dir: number
}

export const IDLE_MS: Record<IdleKind, number> = { yawn: 1900, groom: 2800, look: 2600, tilt: 2400, ear: 700 }
/** 小动作出现的权重:抖耳朵、张望最常见,舔爪子、打哈欠偶尔来一次 */
const IDLE_WEIGHTS: [IdleKind, number][] = [['ear', 4], ['look', 3], ['tilt', 3], ['groom', 2], ['yawn', 2]]

export const PRESS_MS = 150
export const KEYCAP_MS = 900
export const BLINK_MS = 160
/** 最后一次按键之后,爪子还悬在键盘上多久才放下 */
export const TYPING_HOLD_MS = 700
/** 键鼠安静多久之后才做小动作 */
export const QUIET_MS = 3000
/** 键鼠安静多久之后打瞌睡 */
export const DROWSY_MS = 180_000
export const WAKE_MS = 320
/** AI 助手干完活时开心蹦两下的时长 */
export const AGENT_DONE_MS = 900

/**
 * 猫的全部状态。画面每帧直接读这些值;activeUntil 之前全速刷新,之后降到待机帧率。
 * 时间统一用 performance.now() 的毫秒数
 */
export class CatModel {
  breedIndex: number
  hat: Hat = Hat.None
  /** 隐私模式:不显示键名、不亮具体键位,两只爪子轮流轻拍 */
  privacy = false
  /** 暂停同步:猫打瞌睡,不理键鼠 */
  paused = false
  /** 迷你键盘上画键帽刻字 */
  showLegends = true
  /** 键盘下方显示今日敲击数 */
  showCounter = false
  counter = 0
  /** 待机动画:关掉后不做小动作、不打瞌睡 */
  idleMotion = true
  platform: Platform = 'macos'

  activeUntil = 0
  leftPress: Point = Geo.leftRest
  leftPressUntil = 0
  rightPress: Point = Geo.rightRest
  rightPressUntil = 0
  pressedKey: Rect | null = null
  pressedKeyUntil = 0
  private nextTapLeft = true

  /** 左爪这一轮握鼠标的起止时间 */
  mouseActiveSince = 0
  mouseActiveUntil = 0
  mouseClickUntil = 0
  /** 光标在屏幕上的相对位置映射成小鼠标的偏移 */
  mouseOffset: Point = { x: 0, y: 0 }
  /** 视线方向,各分量 -1...1 */
  look: Point = { x: 0, y: 0 }

  lastKeyAt = -Infinity
  /** 最后一次键鼠动静;初值 0 = 启动时算刚动过,不会一上来就打瞌睡 */
  lastInputAt = 0
  /** 从瞌睡里被吵醒的时刻 */
  wokeAt = -Infinity
  idle: Idle | null = null
  /** AI 编程助手的整体状态,由猫窗口汇总多个会话后写进来 */
  agent: AgentSummary = { state: 'idle', source: null, detail: '', sessions: 0 }
  /** 助手干完活的那一刻:开心蹦两下 */
  agentDoneAt = -Infinity

  blinkAt = -Infinity
  keycaps: Keycap[] = []
  shift: Shift | null = null
  bubble: Bubble | null = null

  /** 有动静时通知外面开始逐帧刷新 */
  onPoke: () => void = () => {}

  constructor(breedIndex = 0) {
    this.breedIndex = ((breedIndex % BREEDS.length) + BREEDS.length) % BREEDS.length
  }

  get breed(): Breed {
    return breedAt(this.breedIndex)
  }

  animating(now: number): boolean {
    // 助手在干活 / 等确认时猫一直有动作(替它敲键盘、招手),全速刷新
    return now <= this.activeUntil || this.agent.state !== 'idle'
  }

  poke(until: number) {
    if (until > this.activeUntil) this.activeUntil = until
    this.onPoke()
  }

  /** 键鼠太久没动静:猫自己睡着了 */
  drowsy(now: number): boolean {
    return this.idleMotion && !this.paused && !this.shift && now - this.lastInputAt >= DROWSY_MS
  }

  /** 任何键鼠动静都走这里:吵醒瞌睡,打断舔爪子之类占着爪子的小动作 */
  private touch(now: number) {
    if (this.drowsy(now)) {
      this.wokeAt = now
      this.poke(now + WAKE_MS + 50)
    }
    this.lastInputAt = now
    this.idle = null
  }

  keyDown(key: string, now: number) {
    if (this.paused) return
    this.touch(now)
    this.lastKeyAt = now
    if (this.privacy) {
      this.tap(null, now)
      return
    }
    const rect = rectForKey(key)
    const x = projectX(midX(rect), midY(rect))
    // 左爪在按鼠标时,所有键都交给右爪
    const useLeft = now >= this.mouseActiveUntil && midX(rect) < midX(Geo.keyboard)
    const rest = useLeft ? Geo.leftRest : Geo.rightRest
    const target = {
      x: Math.min(Math.max(x, rest.x - Geo.pawReach), rest.x + Geo.pawReach),
      y: Math.min(midY(rect) - 9, Geo.keyboard.y + Geo.pawDepth),
    }
    this.press(useLeft, target, now)
    this.pressedKey = rect
    this.pressedKeyUntil = now + PRESS_MS
    this.addKeycap(keyLabel(key, this.platform), { x, y: rect.y }, now)
  }

  /** 不落到具体键位的轻拍:隐私模式下的打字、手柄按键。label 为 null 时不飘字 */
  tap(label: string | null, now: number) {
    if (this.paused) return
    this.touch(now)
    this.lastKeyAt = now
    const left = now < this.mouseActiveUntil ? false : this.nextTapLeft
    this.nextTapLeft = !left
    const at = left ? Geo.leftTap : Geo.rightTap
    this.press(left, at, now)
    if (label) this.addKeycap(label, { x: at.x, y: Geo.keyboard.y }, now)
    this.poke(now + TYPING_HOLD_MS + 50)
  }

  private press(left: boolean, target: Point, now: number) {
    if (left) {
      this.leftPress = target
      this.leftPressUntil = now + PRESS_MS
    } else {
      this.rightPress = target
      this.rightPressUntil = now + PRESS_MS
    }
    this.counter += 1
  }

  private addKeycap(text: string, origin: Point, now: number) {
    this.keycaps = [...this.keycaps.filter((k) => now - k.born < KEYCAP_MS).slice(-13), { text, origin, born: now }]
    this.poke(now + KEYCAP_MS + 50)
  }

  private holdMouse(now: number) {
    if (now >= this.mouseActiveUntil) this.mouseActiveSince = now
    this.mouseActiveUntil = now + 800
    this.poke(now + 850)
  }

  mouseMoved(offset: Point, look: Point, now: number) {
    if (this.paused) return
    this.touch(now)
    this.mouseOffset = offset
    this.look = look
    this.holdMouse(now)
  }

  mouseDown(now: number) {
    if (this.paused) return
    this.touch(now)
    this.mouseClickUntil = now + PRESS_MS
    this.counter += 1
    this.holdMouse(now)
  }

  blink(now: number) {
    this.blinkAt = now
    this.poke(now + BLINK_MS + 50)
  }

  /** 键鼠安静时随机来一个小动作;正忙、睡着、换班时不做。random 留给测试注入 */
  idleAct(now: number, random: () => number = Math.random): IdleKind | null {
    if (!this.idleMotion || this.paused || this.shift || this.agent.state !== 'idle' || this.drowsy(now) || now - this.lastInputAt < QUIET_MS) return null
    if (this.idle && now - this.idle.start < IDLE_MS[this.idle.kind]) return null
    const total = IDLE_WEIGHTS.reduce((sum, [, w]) => sum + w, 0)
    let pick = random() * total
    let kind: IdleKind = IDLE_WEIGHTS[0][0]
    for (const [k, w] of IDLE_WEIGHTS) {
      kind = k
      pick -= w
      if (pick < 0) break
    }
    this.idle = { kind, start: now, dir: random() < 0.5 ? -1 : 1 }
    this.poke(now + IDLE_MS[kind] + 50)
    return kind
  }

  /** AI 助手的状态变了:有动静就算醒着(不打瞌睡),并打断手上的小动作 */
  setAgent(summary: AgentSummary, now: number) {
    this.agent = summary
    if (summary.state !== 'idle') {
      this.lastInputAt = now
      this.idle = null
    }
    this.poke(now + 50)
  }

  agentDone(now: number) {
    this.agentDoneAt = now
    this.lastInputAt = now
    this.idle = null
    this.poke(now + AGENT_DONE_MS + 50)
  }

  say(text: string, ms: number, now: number, delay = 0) {
    const start = now + delay
    this.bubble = { text, start, until: start + ms }
    this.poke(start + ms + 50)
  }

  /** 带对峙动画的换班 */
  startShift(to: number, now: number) {
    if (this.shift || to === this.breedIndex) return
    this.shift = { from: this.breedIndex, to, start: now }
    this.idle = null
    this.lastInputAt = now
    this.say(`${breedAt(to).name}来陪班啦`, 2200, now, SHIFT.exitEnd)
    this.poke(now + SHIFT.total + 50)
  }

  /** 换班动画结束后调用,定下新猫 */
  finishShift() {
    if (!this.shift) return
    this.breedIndex = this.shift.to
    this.shift = null
  }

  /** 关了交换动画:直接换 */
  setBreed(index: number, now: number) {
    this.shift = null
    this.breedIndex = ((index % BREEDS.length) + BREEDS.length) % BREEDS.length
    this.say(`${this.breed.name}来陪班啦`, 2000, now)
  }

  /** 选下一只:随机一只,但不是当前这只 */
  nextBreedIndex(): number {
    const others = BREEDS.map((_, i) => i).filter((i) => i !== this.breedIndex)
    return others[Math.floor(Math.random() * others.length)] ?? this.breedIndex
  }
}
