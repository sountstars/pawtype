import { breedAt, BREEDS, Hat, type Breed } from './breeds'
import { Geo, keyLabel, midX, midY, rectForKey, type Platform, type Point, type Rect } from './geo'

export interface Keycap {
  text: string
  origin: Point
  born: number
}

/** 猫猫换班:新猫从左边进场 → 两只猫顶额头炸毛对峙 3 秒 → 旧猫离场 → 新猫坐回键盘前。时间单位毫秒 */
export interface Shift {
  from: number
  to: number
  start: number
}

export const SHIFT = { enterEnd: 900, standoffEnd: 3900, exitEnd: 4700, total: 5300 }

export interface Bubble {
  text: string
  start: number
  until: number
}

export const PRESS_MS = 120
export const KEYCAP_MS = 900
export const BLINK_MS = 160

/**
 * 猫的全部状态。画面每帧直接读这些值;activeUntil 之前逐帧刷新,之后停帧省电。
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
  platform: Platform = 'macos'

  activeUntil = 0
  leftPress: Point = Geo.leftRest
  leftPressUntil = 0
  rightPress: Point = Geo.rightRest
  rightPressUntil = 0
  pressedKey: Rect | null = null
  pressedKeyUntil = 0
  private nextTapLeft = true

  mouseActiveUntil = 0
  mouseClickUntil = 0
  /** 光标在屏幕上的相对位置映射成小鼠标的偏移 */
  mouseOffset: Point = { x: 0, y: 0 }
  /** 视线方向,各分量 -1...1 */
  look: Point = { x: 0, y: 0 }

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
    return now <= this.activeUntil
  }

  poke(until: number) {
    if (until > this.activeUntil) this.activeUntil = until
    this.onPoke()
  }

  keyDown(key: string, now: number) {
    if (this.paused) return
    if (this.privacy) {
      this.tap(null, now)
      return
    }
    const rect = rectForKey(key)
    // 左爪在按鼠标时,所有键都交给右爪
    const useLeft = now >= this.mouseActiveUntil && midX(rect) < midX(Geo.keyboard)
    const rest = useLeft ? Geo.leftRest : Geo.rightRest
    const target = {
      x: Math.min(Math.max(midX(rect), rest.x - Geo.pawReach), rest.x + Geo.pawReach),
      y: midY(rect) - 3,
    }
    this.press(useLeft, target, now)
    this.pressedKey = rect
    this.pressedKeyUntil = now + PRESS_MS
    this.addKeycap(keyLabel(key, this.platform), { x: midX(rect), y: rect.y }, now)
  }

  /** 不落到具体键位的轻拍:隐私模式下的打字、手柄按键。label 为 null 时不飘字 */
  tap(label: string | null, now: number) {
    if (this.paused) return
    const left = now < this.mouseActiveUntil ? false : this.nextTapLeft
    this.nextTapLeft = !left
    const at = left ? Geo.leftTap : Geo.rightTap
    this.press(left, at, now)
    if (label) this.addKeycap(label, { x: at.x, y: Geo.keyboard.y }, now)
    else this.poke(now + PRESS_MS + 50)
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

  mouseMoved(offset: Point, look: Point, now: number) {
    if (this.paused) return
    this.mouseOffset = offset
    this.look = look
    this.mouseActiveUntil = now + 800
    this.poke(now + 850)
  }

  mouseDown(now: number) {
    if (this.paused) return
    this.mouseClickUntil = now + PRESS_MS
    this.mouseActiveUntil = now + 800
    this.counter += 1
    this.poke(now + 850)
  }

  blink(now: number) {
    this.blinkAt = now
    this.poke(now + BLINK_MS + 50)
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
