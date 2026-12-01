import { breedAt, Hat, rgba, type Breed } from './breeds'
import { Geo, KEY_CELLS, STAGE, midX, midY, projectX, rowScale, type KeyCell, type Point, type Rect } from './geo'
import { agentName } from './agent'
import { AGENT_DONE_MS, BLINK_MS, CatModel, IDLE_MS, KEYCAP_MS, PRESS_MS, SHIFT, TYPING_HOLD_MS, WAKE_MS } from './model'

type Ctx = CanvasRenderingContext2D

const FONT = `-apple-system, "PingFang SC", "Segoe UI", "Microsoft YaHei", sans-serif`

/** 正面坐着打字的猫这一帧的姿态 */
interface Pose {
  dx: number
  dy: number
  /** 整体缩放 */
  scale: number
  /** 整只猫绕屁股底下歪多少(弧度,负数往左):伸爪去够鼠标时身子跟着探过去 */
  lean: number
  /** 压扁程度:>0 矮胖,<0 瘦高(起跳、落地时弹一下) */
  squash: number
  /** 眼睛睁开多少:0 闭上,1 全睁 */
  eyeOpen: number
  look: Point
  leftPaw: Point
  rightPaw: Point
  leftShoulder: Point
  /** 歪头的角度(弧度)和点头的位移 */
  headTilt: number
  headDy: number
  /** 呼吸 -1...1 */
  breathe: number
  /** 嘴张开多少(打哈欠) */
  mouth: number
  tongue: boolean
  /** 右耳抖动 -1...1 */
  ear: number
}

/** 换班时侧身站着的猫 */
interface SidePose {
  /** 鼻尖在屏幕上的 x */
  noseX: number
  dy: number
  facingRight: boolean
  /** 弓背、压低脑袋的程度 0...1 */
  arch: number
  /** 炸毛程度 0...1 */
  puff: number
  angry: boolean
  /** 走路的步态相位(弧度),null = 站定 */
  walk: number | null
}

type Actor =
  | { kind: 'front'; breed: Breed; hat: Hat; pose: Pose }
  | { kind: 'side'; breed: Breed; pose: SidePose }

const pose = (over: Partial<Pose> = {}): Pose => ({
  dx: 0, dy: 0, scale: 1, lean: 0, squash: 0, eyeOpen: 1,
  look: { x: 0, y: 0 }, leftPaw: Geo.leftRest, rightPaw: Geo.rightRest, leftShoulder: Geo.leftShoulder,
  headTilt: 0, headDy: 0, breathe: 0, mouth: 0, tongue: false, ear: 0,
  ...over,
})

// ---------- 小工具 ----------

function ellipse(ctx: Ctx, x: number, y: number, w: number, h: number) {
  ctx.beginPath()
  ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2)
}

/** 自己画圆角矩形:老一点的 WebKit(macOS 11)没有 ctx.roundRect */
function roundRect(ctx: Ctx, r: Rect, radius: number) {
  const rad = Math.min(radius, r.w / 2, r.h / 2)
  ctx.beginPath()
  ctx.moveTo(r.x + rad, r.y)
  ctx.arcTo(r.x + r.w, r.y, r.x + r.w, r.y + r.h, rad)
  ctx.arcTo(r.x + r.w, r.y + r.h, r.x, r.y + r.h, rad)
  ctx.arcTo(r.x, r.y + r.h, r.x, r.y, rad)
  ctx.arcTo(r.x, r.y, r.x + r.w, r.y, rad)
  ctx.closePath()
}

function polygon(ctx: Ctx, pts: Point[]) {
  ctx.beginPath()
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
  ctx.closePath()
}

function stroke(ctx: Ctx, color: string, width: number, cap: CanvasLineCap = 'round') {
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.lineCap = cap
  ctx.lineJoin = 'round'
  ctx.stroke()
}

function fill(ctx: Ctx, color: string | CanvasGradient) {
  ctx.fillStyle = color
  ctx.fill()
}

function line(ctx: Ctx, segments: [Point, Point][]) {
  ctx.beginPath()
  for (const [a, b] of segments) {
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
  }
}

function text(ctx: Ctx, s: string, x: number, y: number, size: number, color: string, weight = 600) {
  ctx.font = `${weight} ${size}px ${FONT}`
  ctx.fillStyle = color
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(s, x, y)
}

const easeIn = (x: number) => x * x
const easeOut = (x: number) => 1 - (1 - x) * (1 - x)
const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

// ---------- 配色 ----------

function mix(a: number, b: number, t: number): number {
  const ch = (h: number, s: number) => (h >> s) & 0xff
  const m = (s: number) => Math.round(ch(a, s) + (ch(b, s) - ch(a, s)) * t)
  return (m(16) << 16) | (m(8) << 8) | m(0)
}
const lighten = (h: number, t: number) => mix(h, 0xffffff, t)
const darken = (h: number, t: number) => mix(h, 0x000000, t)
const luminance = (h: number) => 0.299 * ((h >> 16) & 0xff) + 0.587 * ((h >> 8) & 0xff) + 0.114 * (h & 0xff)
const isDark = (b: Breed) => luminance(b.body) < 80
/** 描边:浅色猫用深棕细线;黑猫用一点点亮的线,勾出腿和轮廓 */
const outlineOf = (b: Breed) => (isDark(b) ? 'rgba(255,255,255,0.32)' : rgba(darken(b.bodyShade, 0.55), 0.85))
const OUTLINE_W = 1.2

// ---------- 对称轮廓 ----------

/** 右半边轮廓的一段:相对中线的 dx 和 y */
type Seg = { c1: Point; c2: Point; p: Point } | { p: Point }

/** 由右半边轮廓(从顶部中点顺时针到底部中点)生成左右对称的闭合路径 */
function symmetric(ctx: Ctx, cx: number, start: Point, segs: Seg[]) {
  const at = (q: Point, sign: number) => ({ x: cx + q.x * sign, y: q.y })
  ctx.beginPath()
  const s0 = at(start, 1)
  ctx.moveTo(s0.x, s0.y)
  for (const seg of segs) {
    const p = at(seg.p, 1)
    if ('c1' in seg) {
      const a = at(seg.c1, 1)
      const b = at(seg.c2, 1)
      ctx.bezierCurveTo(a.x, a.y, b.x, b.y, p.x, p.y)
    } else ctx.lineTo(p.x, p.y)
  }
  // 左半边:把右半边倒着走一遍(控制点对调)
  const points = [start, ...segs.map((s) => s.p)]
  for (let i = segs.length - 1; i >= 0; i--) {
    const seg = segs[i]
    const to = at(points[i], -1)
    if ('c1' in seg) {
      const a = at(seg.c2, -1)
      const b = at(seg.c1, -1)
      ctx.bezierCurveTo(a.x, a.y, b.x, b.y, to.x, to.y)
    } else ctx.lineTo(to.x, to.y)
  }
  ctx.closePath()
}

const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })

/** 三次贝塞尔曲线上的点 */
function cubic(c: Point[], t: number): Point {
  const u = 1 - t
  const k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]
  return { x: k[0] * c[0].x + k[1] * c[1].x + k[2] * c[2].x + k[3] * c[3].x, y: k[0] * c[0].y + k[1] * c[1].y + k[2] * c[2].y + k[3] * c[3].y }
}

/** 圆脸:脸颊鼓、下巴圆 */
const HEAD: [Point, Seg[]] = [
  { x: 0, y: 30 },
  [
    { c1: { x: 30, y: 30 }, c2: { x: 53, y: 46 }, p: { x: 54, y: 76 } },
    { c1: { x: 55, y: 104 }, c2: { x: 30, y: 119 }, p: { x: 0, y: 119 } },
  ],
]
/** 豆子形的坐姿:脑袋坐进身子里,圆肩膀,往下鼓成圆滚滚的屁股 */
const BODY: [Point, Seg[]] = [
  { x: 0, y: 118 },
  [
    { c1: { x: 26, y: 118 }, c2: { x: 44, y: 132 }, p: { x: 50, y: 156 } },
    { c1: { x: 58, y: 184 }, c2: { x: 72, y: 204 }, p: { x: 72, y: 232 } },
    { c1: { x: 72, y: 256 }, c2: { x: 60, y: 267 }, p: { x: 40, y: 267 } },
    { p: { x: 0, y: 267 } },
  ],
]

/** 深色的脸(黑猫、暹罗的面罩)上,线条要用浅色才看得见 */
const darkFace = (b: Breed) => isDark(b) || b.mask !== null
const faceLine = (b: Breed) => (darkFace(b) ? 'rgba(255,255,255,0.6)' : rgba(b.line, 0.9))

// ---------- 场景 ----------

/** 画整个场景:猫(换班时两只侧身对峙)、键盘、鼠标、飘起来的键帽、对话气泡 */
export function drawScene(ctx: Ctx, model: CatModel, now: number) {
  ctx.clearRect(0, 0, STAGE.w, STAGE.h)
  drawShadow(ctx)
  const actors = cast(model, now)
  for (const a of actors) {
    if (a.kind === 'side') drawStanding(ctx, a.breed, a.pose, now)
    else withPose(ctx, a.pose, () => drawSeated(ctx, a.breed, a.hat, a.pose, now))
  }
  drawKeyboard(ctx, model, now)
  drawMouse(ctx, model, now)
  for (const a of actors) {
    if (a.kind === 'front') withPose(ctx, a.pose, () => drawLegs(ctx, a.breed, a.pose))
  }
  drawShiftMarks(ctx, model, now)
  drawAgentBadge(ctx, model, now)
  drawCounter(ctx, model)
  drawKeycaps(ctx, model, now)
  drawSnooze(ctx, model, now)
  drawBubble(ctx, model, now)
}

/** 只画一只猫的头和上半身(设置页的品种头像用) */
export function drawPortrait(ctx: Ctx, breed: Breed, hat: Hat, width: number, height: number) {
  const crop = { x: 80, y: 36, w: 140, h: 156 }
  const s = Math.min(width / crop.w, height / crop.h)
  ctx.save()
  ctx.clearRect(0, 0, width, height)
  ctx.translate((width - crop.w * s) / 2, (height - crop.h * s) / 2)
  ctx.scale(s, s)
  ctx.translate(-crop.x, -crop.y)
  const p = pose()
  drawSeated(ctx, breed, hat, p, 0)
  ctx.restore()
}

function withPose(ctx: Ctx, p: Pose, draw: () => void) {
  ctx.save()
  ctx.translate(p.dx, p.dy)
  ctx.translate(Geo.pivot.x, Geo.pivot.y)
  ctx.rotate(p.lean)
  ctx.scale(p.scale * (1 + 0.07 * p.squash), p.scale * (1 - 0.09 * p.squash))
  ctx.translate(-Geo.pivot.x, -Geo.pivot.y)
  draw()
  ctx.restore()
}

/** 地上的影子:垫在猫和键盘底下 */
function drawShadow(ctx: Ctx) {
  ctx.save()
  ctx.translate(146, 326)
  ctx.scale(1, 0.07)
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 150)
  g.addColorStop(0, 'rgba(50,40,30,0.22)')
  g.addColorStop(1, 'rgba(50,40,30,0)')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(0, 0, 150, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

/** 对峙时两只猫鼻尖碰鼻尖的位置 */
const STANDOFF_X = 160
const NOSE_NEW = STANDOFF_X - 3
const NOSE_OLD = STANDOFF_X + 3
/** 侧身猫比正面坐着的猫画大一点,两只对峙时正好撑满画面 */
const SIDE_SCALE = 1.06
/** 侧身猫从鼻尖到尾巴的长度:转身时鼻尖要挪这么远,身子才留在原地 */
const SIDE_LENGTH = 148 * SIDE_SCALE
/** 对峙完新猫往前踱几步,身子正好到键盘正后方 */
const SEAT_SHIFT = 78

/** 这一帧台上有谁、什么姿态 */
function cast(model: CatModel, now: number): Actor[] {
  const s = model.shift
  if (!s) return [{ kind: 'front', breed: model.breed, hat: model.hat, pose: workingPose(model, now) }]
  const t = now - s.start
  const from = breedAt(s.from)
  const to = breedAt(s.to)
  const walk = (t / 1000) * 13
  const side = (breed: Breed, over: Partial<SidePose>): Actor => ({
    kind: 'side', breed,
    pose: { noseX: 0, dy: 0, facingRight: true, arch: 0, puff: 0, angry: false, walk: null, ...over },
  })

  if (t < SHIFT.enterEnd) {
    // 新猫从左边走进来,越走越慢
    const e = 1 - Math.pow(1 - t / SHIFT.enterEnd, 1.6)
    const comer = side(to, { noseX: NOSE_NEW - 175 * (1 - e), walk: e < 0.985 ? walk : null })
    if (t < SHIFT.notice) {
      // 旧猫还坐着:扭头看过去、抖耳朵,然后一蹿
      const jump = clamp01((t - (SHIFT.notice - 140)) / 140)
      const front = pose({
        look: { x: -0.95, y: 0.3 }, headTilt: -0.07 * clamp01(t / 200), ear: Math.sin(t / 55),
        dy: -9 * jump, squash: -0.6 * jump,
      })
      return [{ kind: 'front', breed: from, hat: model.hat, pose: front }, comer]
    }
    const k = clamp01((t - SHIFT.notice) / (SHIFT.enterEnd - SHIFT.notice))
    const hop = -Math.sin(Math.PI * clamp01((t - SHIFT.notice) / 280)) * 9
    return [side(from, { noseX: NOSE_OLD + 24 * (1 - easeOut(k)), facingRight: false, dy: hop, arch: 0.35 * k, puff: 0.3 * k }), comer]
  }
  if (t < SHIFT.standoffEnd) {
    // 弓背顶鼻子:一起发抖,你顶过来我顶回去
    const k = clamp01((t - SHIFT.enterEnd) / 300)
    const sec = t / 1000
    const push = (Math.sin(sec * 46) * 0.9 + Math.sin(sec * 4.2) * 2.4) * k
    return [
      side(from, { noseX: NOSE_OLD + push, facingRight: false, arch: 0.35 + 0.65 * k, puff: 0.3 + 0.7 * k, angry: true }),
      side(to, { noseX: NOSE_NEW + push, arch: k, puff: k, angry: k > 0.3 }),
    ]
  }
  if (t < SHIFT.exitEnd) {
    // 旧猫原地一跳掉头,往右走掉;新猫消了气,踱到键盘正后方
    const u = (t - SHIFT.standoffEnd) / (SHIFT.exitEnd - SHIFT.standoffEnd)
    const calm = 1 - clamp01((t - SHIFT.standoffEnd) / 350)
    const hop = -Math.sin(Math.PI * clamp01(u / 0.2)) * 7
    const stroll = clamp01((u - 0.25) / 0.6)
    return [
      side(from, { noseX: NOSE_OLD + SIDE_LENGTH + 195 * easeIn(u), dy: hop, walk: u > 0.15 ? walk : null, arch: 0.3 * calm, puff: 0.5 * calm }),
      side(to, {
        noseX: NOSE_NEW + SEAT_SHIFT * (stroll * stroll * (3 - 2 * stroll)),
        walk: stroll > 0 && stroll < 1 ? walk : null, arch: calm, puff: calm, angry: calm > 0.6,
      }),
    ]
  }
  // 新猫一蹿,落下来已经坐在键盘前
  const u = clamp01((t - SHIFT.exitEnd) / (SHIFT.total - SHIFT.exitEnd))
  if (u < 0.3) return [side(to, { noseX: NOSE_NEW + SEAT_SHIFT, dy: -16 * easeOut(u / 0.3) })]
  const v = (u - 0.3) / 0.7
  const fall = clamp01(v / 0.45)
  const land = clamp01((v - 0.45) / 0.55)
  return [{
    kind: 'front', breed: to, hat: model.hat,
    pose: pose({ dy: -16 * (1 - easeIn(fall)), squash: fall < 1 ? -0.5 * (1 - fall) : Math.sin(Math.PI * land) * 0.8 }),
  }]
}
/** 爪子这一下按到了几成:快速按下去,慢一点抬起来 */
function pressAmount(until: number, now: number): number {
  const left = until - now
  if (left <= 0 || left > PRESS_MS) return 0
  const x = 1 - left / PRESS_MS
  return x < 0.35 ? easeOut(x / 0.35) : 1 - easeIn((x - 0.35) / 0.65)
}

/** 画布上的一点换算到猫自己的坐标(抵消 withPose 里的平移和歪身子),让爪子在画布上正好落到那个点 */
function toCatSpace(q: Point, p: Pose): Point {
  const x = q.x - p.dx - Geo.pivot.x
  const y = q.y - p.dy - Geo.pivot.y
  const c = Math.cos(-p.lean)
  const sn = Math.sin(-p.lean)
  return { x: Geo.pivot.x + x * c - y * sn, y: Geo.pivot.y + x * sn + y * c }
}

/** 键盘上按一下的节奏:助手干活时猫替它敲,左右爪轮流 */
const AGENT_BEAT_MS = 150

/**
 * AI 助手的状态叠加到坐姿上:
 * 干活中 —— 你没在打字时,猫低头替它在键盘上噼里啪啦地敲;
 * 等确认 —— 抬头看着你,举起右爪招手;
 * 刚干完 —— 闭眼开心地蹦两下
 */
function agentPose(model: CatModel, p: Pose, now: number, onMouse: boolean) {
  const typing = now - model.lastKeyAt < TYPING_HOLD_MS
  if (model.agent.state === 'working' && !typing) {
    const beat = Math.floor(now / AGENT_BEAT_MS)
    const left = beat % 2 === 0 && !onMouse
    const x = (now % AGENT_BEAT_MS) / AGENT_BEAT_MS
    const down = x < 0.35 ? easeOut(x / 0.35) : 1 - easeIn((x - 0.35) / 0.65)
    const rest = left ? Geo.leftRest : Geo.rightRest
    // 每一下落在附近不同的键上
    const jitter = (((beat * 2654435761) >>> 0) % 3 - 1) * 12
    const lifted = { x: rest.x, y: rest.y - 18 }
    const hit = { x: rest.x + jitter, y: Geo.keyboard.y + Geo.pawDepth }
    const paw = lerp(lifted, hit, down)
    if (left) p.leftPaw = paw
    else p.rightPaw = paw
    if (!onMouse) {
      const other = left ? Geo.rightRest : Geo.leftRest
      const otherPaw = { x: other.x, y: other.y - 18 }
      if (left) p.rightPaw = otherPaw
      else p.leftPaw = otherPaw
      p.look = { x: 0, y: 0.75 }
    }
    p.headDy += down * 1.2
  }
  if (model.agent.state === 'waiting' && !typing) {
    const wave = Math.sin(now / 130)
    // 右爪举到脸旁边左右摆,像在招呼你
    p.rightPaw = { x: 206 + wave * 8, y: 156 - Math.abs(wave) * 5 }
    p.look = { x: 0, y: -0.15 }
    p.headTilt = 0.08 + Math.sin(now / 420) * 0.03
  }
  const done = (now - model.agentDoneAt) / AGENT_DONE_MS
  if (done >= 0 && done < 1) {
    const hop = Math.abs(Math.sin(done * Math.PI * 2))
    p.dy -= hop * 9
    p.squash += (hop > 0.9 ? -0.4 : 0.3) * (1 - done)
    p.eyeOpen = 0
  }
}

/** 平时坐在键盘前的姿态:呼吸、打字、握鼠标、打瞌睡,以及没事时的小动作 */
function workingPose(model: CatModel, now: number): Pose {
  // 助手在干活 / 等确认时猫醒着帮忙盯,哪怕暂停了键鼠同步
  const asleep = (model.paused || model.drowsy(now)) && model.agent.state === 'idle'
  const p = pose({ look: asleep ? { x: 0, y: 0 } : model.look })
  const blinking = now >= model.blinkAt && now - model.blinkAt < BLINK_MS
  p.eyeOpen = asleep || blinking ? 0 : 1
  p.breathe = Math.sin((now / 1000) * (asleep ? 1.2 : 1.8))
  p.headDy = p.breathe * 0.7
  if (asleep) {
    p.headTilt = 0.08
    p.headDy = 4 + p.breathe * 1.6
    return p
  }
  const woke = now - model.wokeAt
  if (woke >= 0 && woke < WAKE_MS) {
    const k = Math.sin((Math.PI * woke) / WAKE_MS)
    p.dy = -6 * k
    p.squash = -0.5 * k
  }

  // 刚打过字:两只爪子悬在键盘上方,轮到谁谁往下按
  const hover = clamp01((TYPING_HOLD_MS - (now - model.lastKeyAt)) / 220) * 26
  const leftRest = { x: Geo.leftRest.x, y: Geo.leftRest.y - hover }
  const rightRest = { x: Geo.rightRest.x, y: Geo.rightRest.y - hover }
  const leftDown = pressAmount(model.leftPressUntil, now)
  const rightDown = pressAmount(model.rightPressUntil, now)
  p.leftPaw = lerp(leftRest, model.leftPress, leftDown)
  p.rightPaw = lerp(rightRest, model.rightPress, rightDown)
  p.headDy += Math.max(leftDown, rightDown) * 1.6

  const onMouse = easeOut(Math.min(clamp01((now - model.mouseActiveSince) / 140), clamp01((model.mouseActiveUntil - now) / 180)))
  if (onMouse > 0) {
    const click = now < model.mouseClickUntil ? 2.5 : 0
    // 身子往鼠标那边探,左前腿从身体侧面伸出去
    p.lean = -0.1 * onMouse
    p.dx = -6 * onMouse
    const grip = { x: Geo.mouse.x + model.mouseOffset.x + 3, y: Geo.mouse.y + model.mouseOffset.y - 9 + click }
    p.leftPaw = lerp(p.leftPaw, toCatSpace(grip, p), onMouse)
    p.leftShoulder = lerp(Geo.leftShoulder, Geo.leftShoulderOnMouse, onMouse)
  }

  agentPose(model, p, now, onMouse > 0)

  const idle = model.idle
  const u = idle ? (now - idle.start) / IDLE_MS[idle.kind] : -1
  if (idle && u >= 0 && u < 1) {
    // 起止各用两成时间过渡,中间保持
    const hold = easeOut(Math.min(1, u / 0.2, (1 - u) / 0.2))
    switch (idle.kind) {
      case 'yawn':
        p.mouth = hold
        p.eyeOpen = Math.min(p.eyeOpen, 1 - hold)
        p.headTilt = -0.06 * hold * idle.dir
        p.headDy -= 3 * hold
        break
      case 'groom':
        // 抬起右爪舔一舔
        p.rightPaw = lerp(p.rightPaw, { x: 158, y: 152 + Math.sin(now / 85) * 3 }, hold)
        p.headTilt = 0.1 * hold
        p.headDy += 3 * hold
        p.eyeOpen = Math.min(p.eyeOpen, 1 - hold)
        p.tongue = hold > 0.6
        break
      case 'look':
        p.look = { x: Math.sin(u * Math.PI * 2) * 0.95 * idle.dir, y: 0.15 * hold }
        p.headTilt = Math.sin(u * Math.PI * 2) * 0.04 * idle.dir
        break
      case 'tilt':
        p.headTilt = 0.14 * hold * idle.dir
        break
      case 'ear':
        p.ear = Math.sin(u * Math.PI * 4) * (1 - u)
        break
    }
  }
  return p
}

// ---------- 正面坐着的猫 ----------

/** 脑袋跟视线:整颗头的位移(像素)、歪头(弧度),以及五官相对脸再多挪的像素 */
const HEAD_FOLLOW = { x: 3, y: 2, tilt: 0.05, faceX: 2.5, faceY: 1.5 }

function drawSeated(ctx: Ctx, breed: Breed, hat: Hat, p: Pose, now: number) {
  drawTail(ctx, breed, now)
  drawBody(ctx, breed, p)
  ctx.save()
  // 脑袋跟着视线微微转过去:朝那边挪几像素、歪一点,五官再多挪一点做出转头的立体感
  ctx.translate(Geo.neck.x + p.look.x * HEAD_FOLLOW.x, Geo.headDrop + Geo.neck.y + p.headDy + p.look.y * HEAD_FOLLOW.y)
  ctx.rotate(p.headTilt + p.look.x * HEAD_FOLLOW.tilt)
  ctx.translate(-Geo.neck.x, -Geo.neck.y)
  drawEars(ctx, breed, p)
  drawHead(ctx, breed, p)
  drawHat(ctx, hat)
  ctx.restore()
}

/** 尾巴从屁股右边绕出来,尾尖慢悠悠地摆 */
function drawTail(ctx: Ctx, breed: Breed, now: number) {
  const t = now / 1000
  const sway = Math.sin(t * 1.5) * 6 + Math.sin(t * 3.7) * 2
  const path = () => {
    ctx.beginPath()
    ctx.moveTo(196, 254)
    ctx.bezierCurveTo(232, 262, 246, 238 + sway * 0.3, 258 + sway * 0.4, 222 - sway * 0.3)
    ctx.bezierCurveTo(264 + sway * 0.6, 213 - sway * 0.5, 273 + sway, 206 - sway * 0.6, 283 + sway * 0.8, 210 - sway)
  }
  path()
  stroke(ctx, outlineOf(breed), 15 + OUTLINE_W * 2)
  path()
  stroke(ctx, rgba(breed.tail), 15)
  if (breed.tailRing !== null) {
    path()
    ctx.setLineDash([5, 8])
    ctx.lineDashOffset = -3
    stroke(ctx, rgba(breed.tailRing), 15, 'butt')
    ctx.setLineDash([])
    ctx.lineDashOffset = 0
  }
}

function drawBody(ctx: Ctx, breed: Breed, p: Pose) {
  const outline = outlineOf(breed)
  ctx.save()
  // 呼吸:肚子一鼓一鼓
  ctx.translate(150, 267)
  ctx.scale(1 + 0.012 * p.breathe, 1 + 0.004 * p.breathe)
  ctx.translate(-150, -267)
  const body = () => symmetric(ctx, 150, ...BODY)
  body()
  fill(ctx, rgba(breed.body))

  ctx.save()
  body()
  ctx.clip()
  // 很轻的阴影:下巴底下一圈、屁股往下渐深,靠它分出体积,不靠线
  const shade = (x: number, y: number, r: number, alpha: number) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, rgba(breed.bodyShade, alpha))
    g.addColorStop(1, rgba(breed.bodyShade, 0))
    ctx.fillStyle = g
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  }
  shade(150, 160, 46, 0.55)
  shade(150, 262, 62, 0.45)
  for (const sign of [-1, 1]) shade(150 + sign * 62, 236, 34, 0.5)
  if (breed.muzzle !== null) {
    // 白围兜(橘白虎斑):接着白嘴套往下的一块
    ctx.beginPath()
    ctx.moveTo(150, 140)
    ctx.bezierCurveTo(180, 140, 190, 176, 180, 212)
    ctx.bezierCurveTo(172, 232, 128, 232, 120, 212)
    ctx.bezierCurveTo(110, 176, 120, 140, 150, 140)
    fill(ctx, rgba(breed.belly))
  }
  if (breed.cowPatch) {
    ellipse(ctx, 64, 190, 54, 58)
    fill(ctx, rgba(breed.ear))
    ellipse(ctx, 172, 148, 40, 34)
    fill(ctx, rgba(breed.ear))
  }
  if (breed.stripe !== null) {
    const segs: [Point, Point][] = []
    for (let y = 170; y <= 246; y += 16) {
      const w = 54 + (y - 170) * 0.22
      segs.push([{ x: 150 - w - 4, y }, { x: 150 - w + 15, y: y + 5 }], [{ x: 150 + w + 4, y }, { x: 150 + w - 15, y: y + 5 }])
    }
    line(ctx, segs)
    stroke(ctx, rgba(breed.stripe, 0.75), 4)
  }
  ctx.restore()
  body()
  stroke(ctx, outline, OUTLINE_W)

  // 后脚:从屁股两边探出来一点
  for (const sign of [-1, 1]) {
    ellipse(ctx, 150 + sign * 58 - 14, 253, 28, 15)
    fill(ctx, rgba(breed.paw))
    stroke(ctx, outline, OUTLINE_W)
  }
  ctx.restore()
}

function drawEars(ctx: Ctx, breed: Breed, p: Pose) {
  for (const sign of [-1, 1]) {
    const x = (dx: number) => 150 + dx * sign
    ctx.save()
    if (sign === 1 && p.ear !== 0) {
      ctx.translate(182, 46)
      ctx.rotate(p.ear * 0.24)
      ctx.translate(-182, -46)
    }
    ctx.beginPath()
    ctx.moveTo(x(14), 42)
    ctx.bezierCurveTo(x(22), 30, x(34), 17, x(45), 9)
    ctx.bezierCurveTo(x(50), 22, x(54), 40, x(54), 64)
    ctx.closePath()
    fill(ctx, rgba(breed.ear))
    stroke(ctx, outlineOf(breed), OUTLINE_W)
    ctx.beginPath()
    ctx.moveTo(x(25), 44)
    ctx.bezierCurveTo(x(30), 35, x(37), 26, x(43), 20)
    ctx.bezierCurveTo(x(46), 29, x(48), 41, x(48), 55)
    ctx.closePath()
    fill(ctx, rgba(lighten(breed.earInner, 0.12), 0.8))
    ctx.restore()
  }
}

function drawHead(ctx: Ctx, breed: Breed, p: Pose) {
  const head = () => symmetric(ctx, 150, ...HEAD)
  head()
  fill(ctx, rgba(breed.body))

  ctx.save()
  head()
  ctx.clip()
  if (breed.mask !== null) {
    // 暹罗面罩:鼻子最深,往外晕开盖住两只眼睛
    const m = ctx.createRadialGradient(150, 88, 2, 150, 84, 50)
    m.addColorStop(0, rgba(breed.mask, 0.98))
    m.addColorStop(0.42, rgba(breed.mask, 0.9))
    m.addColorStop(0.75, rgba(breed.mask, 0.3))
    m.addColorStop(1, rgba(breed.mask, 0))
    ctx.fillStyle = m
    ctx.fillRect(90, 30, 120, 92)
  }
  if (breed.muzzle !== null) {
    ctx.beginPath()
    ctx.moveTo(150, 74)
    ctx.bezierCurveTo(140, 76, 134, 88, 128, 98)
    ctx.bezierCurveTo(122, 108, 112, 115, 98, 121)
    ctx.lineTo(202, 121)
    ctx.bezierCurveTo(188, 115, 178, 108, 172, 98)
    ctx.bezierCurveTo(166, 88, 160, 76, 150, 74)
    fill(ctx, rgba(breed.muzzle))
  }
  if (breed.cowPatch) {
    ellipse(ctx, 106, 12, 88, 50)
    fill(ctx, rgba(breed.ear))
  }
  if (breed.stripe !== null) {
    line(ctx, [
      [{ x: 142, y: 34 }, { x: 144, y: 48 }],
      [{ x: 150, y: 32 }, { x: 150, y: 49 }],
      [{ x: 158, y: 34 }, { x: 156, y: 48 }],
      [{ x: 98, y: 80 }, { x: 110, y: 83 }],
      [{ x: 202, y: 80 }, { x: 190, y: 83 }],
    ])
    stroke(ctx, rgba(breed.stripe), 3.2)
  }
  if (!darkFace(breed)) {
    for (const x of [114, 186]) {
      const b = ctx.createRadialGradient(x, 96, 0, x, 96, 10)
      b.addColorStop(0, rgba(0xff8fa3, 0.32))
      b.addColorStop(1, rgba(0xff8fa3, 0))
      ctx.fillStyle = b
      ctx.fillRect(x - 11, 85, 22, 22)
    }
  }
  ctx.restore()
  head()
  stroke(ctx, outlineOf(breed), OUTLINE_W)

  ctx.save()
  ctx.translate(p.look.x * HEAD_FOLLOW.faceX, p.look.y * HEAD_FOLLOW.faceY)
  drawEye(ctx, Geo.eyeLeft, 14.5, 16.5, breed, p.look, p.eyeOpen)
  drawEye(ctx, Geo.eyeRight, 14.5, 16.5, breed, p.look, p.eyeOpen)

  // 小鼻子
  ctx.beginPath()
  ctx.moveTo(146.5, 89.5)
  ctx.quadraticCurveTo(150, 88.3, 153.5, 89.5)
  ctx.quadraticCurveTo(152.5, 92.6, 150, 94)
  ctx.quadraticCurveTo(147.5, 92.6, 146.5, 89.5)
  fill(ctx, rgba(breed.nose))
  if (p.mouth > 0.05) {
    // 打哈欠:张大嘴,露一点舌头
    const w = 3 + 4.5 * p.mouth
    const h = 2 + 8 * p.mouth
    ellipse(ctx, 150 - w, 96, w * 2, h * 2)
    fill(ctx, rgba(0x7a2633))
    stroke(ctx, faceLine(breed), 1)
    ellipse(ctx, 150 - w * 0.6, 96 + h * 1.05, w * 1.2, h * 0.8)
    fill(ctx, rgba(0xf08a9b))
  } else {
    ctx.beginPath()
    ctx.moveTo(150, 94)
    ctx.lineTo(150, 96.5)
    ctx.quadraticCurveTo(148.5, 99.5, 145, 98.5)
    ctx.moveTo(150, 96.5)
    ctx.quadraticCurveTo(151.5, 99.5, 155, 98.5)
    stroke(ctx, faceLine(breed), 1.1)
    if (p.tongue) {
      ellipse(ctx, 147.4, 97.5, 5.2, 6)
      fill(ctx, rgba(0xf08a9b))
    }
  }

  // 胡须:短短三根,略微伸出脸外
  ctx.beginPath()
  for (let i = 0; i < 3; i++) {
    for (const sign of [-1, 1]) {
      ctx.moveTo(150 + sign * 37, 93 + i * 4)
      ctx.lineTo(150 + sign * 60, 89 + i * 7)
    }
  }
  stroke(ctx, isDark(breed) ? rgba(breed.whisker[0], breed.whisker[1]) : rgba(breed.line, 0.65), 0.9)
  ctx.restore()
}

/**
 * 一只眼睛:竖椭圆的大瞳孔。open 小于 1 时上眼皮压下来;
 * angry 不为 0 时眼皮斜着压(1 = 朝右的一头低,-1 = 朝左的一头低),瞳孔缩成细缝
 */
function drawEye(ctx: Ctx, c: Point, rx: number, ry: number, breed: Breed, look: Point, open: number, angry: -1 | 0 | 1 = 0) {
  if (open < 0.12) {
    ctx.beginPath()
    ctx.moveTo(c.x - rx + 1, c.y + 1)
    ctx.quadraticCurveTo(c.x, c.y + ry * 0.5, c.x + rx - 1, c.y + 1)
    stroke(ctx, faceLine(breed), 2)
    return
  }
  const top = c.y - ry + (1 - open) * ry * 1.7
  const low = top + (angry ? ry * 0.95 : 0)
  const high = top + (angry ? ry * 0.1 : 0)
  const yLeft = angry === -1 ? low : high
  const yRight = angry === 1 ? low : high
  const lidded = open < 1 || angry !== 0
  ctx.save()
  if (lidded) {
    polygon(ctx, [
      { x: c.x - rx - 3, y: yLeft }, { x: c.x + rx + 3, y: yRight },
      { x: c.x + rx + 3, y: c.y + ry + 3 }, { x: c.x - rx - 3, y: c.y + ry + 3 },
    ])
    ctx.clip()
  }
  // 平涂的大眼睛,只留一圈细边
  ellipse(ctx, c.x - rx, c.y - ry, rx * 2, ry * 2)
  fill(ctx, rgba(lighten(breed.eye, 0.08)))
  stroke(ctx, rgba(darken(breed.eye, 0.5), 0.75), 0.9)
  // 瞳孔跟着光标走
  const pw = rx * (angry ? 0.22 : 0.46)
  const ph = ry * 0.76
  const pupil = { x: c.x + look.x * rx * 0.32, y: c.y + look.y * ry * 0.2 }
  ellipse(ctx, pupil.x - pw, pupil.y - ph, pw * 2, ph * 2)
  fill(ctx, '#141110')
  const hr = rx * 0.17
  ellipse(ctx, pupil.x - pw * 0.4 - hr, pupil.y - ph * 0.5 - hr, hr * 2, hr * 2)
  fill(ctx, '#fff')
  ctx.restore()
  if (lidded) {
    line(ctx, [[{ x: c.x - rx, y: yLeft }, { x: c.x + rx, y: yRight }]])
    stroke(ctx, faceLine(breed), 1.8)
  }
}

/** 前腿:平时并排立在身前;抬起来时正面看是往前伸,腿缩短一截;按下去时伸到键盘上。暹罗这种重点色越往下越深 */
function drawLegs(ctx: Ctx, breed: Breed, p: Pose) {
  drawLeg(ctx, breed, p.leftShoulder, p.leftPaw)
  drawLeg(ctx, breed, Geo.rightShoulder, p.rightPaw)
}

function drawLeg(ctx: Ctx, breed: Breed, s: Point, paw: Point) {
  const outline = outlineOf(breed)
  const wp = 12.5
  const [left, right] = limb([s, lerp(s, paw, 0.5), paw], [30, 26, wp * 2])
  const path = () => {
    ctx.beginPath()
    ctx.moveTo(left[0].x, left[0].y)
    for (const q of left.slice(1)) ctx.lineTo(q.x, q.y)
    for (const q of [...right].reverse()) ctx.lineTo(q.x, q.y)
  }
  const g = ctx.createLinearGradient(s.x, s.y, paw.x, paw.y)
  g.addColorStop(0, rgba(breed.body, 0))
  g.addColorStop(0.2, rgba(breed.body))
  g.addColorStop(0.45, rgba(breed.body))
  g.addColorStop(0.9, rgba(breed.paw))
  g.addColorStop(1, rgba(breed.paw))
  path()
  ctx.closePath()
  fill(ctx, g)
  // 圆爪子
  ellipse(ctx, paw.x - wp, paw.y - wp * 0.86, wp * 2, wp * 1.72)
  fill(ctx, rgba(breed.paw))
  // 两侧轮廓从肩膀处渐渐显出来,和身体连成一体,不留横向的断口
  const edge = ctx.createLinearGradient(s.x, s.y, paw.x, paw.y)
  edge.addColorStop(0, 'rgba(0,0,0,0)')
  edge.addColorStop(0.35, outline)
  edge.addColorStop(1, outline)
  ctx.strokeStyle = edge
  ctx.lineWidth = OUTLINE_W
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const side of [left, right]) {
    ctx.beginPath()
    polyline(ctx, side)
    ctx.stroke()
  }
  ellipse(ctx, paw.x - wp, paw.y - wp * 0.86, wp * 2, wp * 1.72)
  ctx.save()
  // 爪子只描下半圈,上半圈和腿连着
  ctx.beginPath()
  ctx.rect(paw.x - wp - 2, paw.y - 2, wp * 2 + 4, wp + 4)
  ctx.clip()
  ellipse(ctx, paw.x - wp, paw.y - wp * 0.86, wp * 2, wp * 1.72)
  stroke(ctx, outline, OUTLINE_W)
  ctx.restore()
  // 脚趾缝
  ctx.beginPath()
  for (const t of [-4.5, 4.5]) {
    ctx.moveTo(paw.x + t, paw.y + wp * 0.86 - 0.5)
    ctx.lineTo(paw.x + t * 0.92, paw.y + wp * 0.86 - 5)
  }
  stroke(ctx, outline, 1)
}

// ---------- 换班时侧身站着的猫 ----------

/**
 * 一条有关节的腿:中线是穿过各关节点(腿根 → 膝 → 脚踝 → 脚)的平滑曲线,
 * widths 是每个关节处的粗细;返回轮廓的左右两条边
 */
function limb(joints: Point[], widths: number[]): [Point[], Point[]] {
  const left: Point[] = []
  const right: Point[] = []
  const at = (i: number) => joints[Math.min(joints.length - 1, Math.max(0, i))]
  const steps = 6
  for (let seg = 0; seg < joints.length - 1; seg++) {
    // Catmull-Rom:曲线正好穿过每个关节
    const p0 = at(seg - 1)
    const p1 = at(seg)
    const p2 = at(seg + 1)
    const p3 = at(seg + 2)
    for (let i = seg === 0 ? 0 : 1; i <= steps; i++) {
      const t = i / steps
      const pos = (k: 'x' | 'y') =>
        0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t * t * t)
      const der = (k: 'x' | 'y') =>
        0.5 * ((p2[k] - p0[k]) + 2 * (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t + 3 * (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t * t)
      const p = { x: pos('x'), y: pos('y') }
      const d = { x: der('x'), y: der('y') }
      const len = Math.max(0.01, Math.hypot(d.x, d.y))
      const w = (widths[seg] + (widths[seg + 1] - widths[seg]) * t) / 2
      const n = { x: (-d.y / len) * w, y: (d.x / len) * w }
      left.push({ x: p.x + n.x, y: p.y + n.y })
      right.push({ x: p.x - n.x, y: p.y - n.y })
    }
  }
  return [left, right]
}

function polyline(ctx: Ctx, pts: Point[]) {
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
}

/** 背上炸起来的一小撮毛:沿曲线的 from…to 一段画几个毛尖 */
function tuft(ctx: Ctx, curve: Point[], from: number, to: number, count: number, height: number, color: string, outline: string) {
  for (let i = 0; i < count; i++) {
    const p0 = cubic(curve, from + ((to - from) * i) / count)
    const p1 = cubic(curve, from + ((to - from) * (i + 1)) / count)
    const len = Math.max(0.01, Math.hypot(p1.x - p0.x, p1.y - p0.y))
    // 曲线从脖子往屁股走(x 递减),朝上的一侧是外侧
    const n = { x: (p1.y - p0.y) / len, y: -(p1.x - p0.x) / len }
    const tip = { x: (p0.x + p1.x) / 2 + n.x * height + 2, y: (p0.y + p1.y) / 2 + n.y * height }
    polygon(ctx, [{ x: p0.x - n.x, y: p0.y - n.y }, tip, { x: p1.x - n.x, y: p1.y - n.y }])
    fill(ctx, color)
    ctx.beginPath()
    polyline(ctx, [p0, tip, p1])
    stroke(ctx, outline, OUTLINE_W)
  }
}

/**
 * 局部坐标:面朝右,鼻尖在 x=0,脚下的地面在 y=0,往上为负;身子从 x=0 一直到尾巴 x≈-148。
 * 四条腿会走路;生气时弓背、压低脑袋、耳朵往后压、眯眼哈气,背上炸起一撮毛,尾巴变粗乱甩
 */
function drawStanding(ctx: Ctx, breed: Breed, sp: SidePose, now: number) {
  const outline = outlineOf(breed)
  const a = sp.arch
  const sec = now / 1000
  ctx.save()
  ctx.translate(sp.noseX, Geo.ground + sp.dy)
  ctx.scale(sp.facingRight ? SIDE_SCALE : -SIDE_SCALE, SIDE_SCALE)
  // 走路时身子跟着一颠一颠
  const bob = sp.walk === null ? 0 : -Math.abs(Math.sin(sp.walk)) * 1.6

  // 腿:腿根粗、脚踝细,和身子连成一个轮廓;remote = 远处那一侧,颜色暗一档
  const leg = (topX: number, footX: number, hind: boolean, remote: boolean, phase: number) => {
    const swing = sp.walk === null ? 0 : Math.sin(sp.walk + phase) * 9
    const lift = sp.walk === null ? 0 : Math.max(0, Math.cos(sp.walk + phase)) * 5
    // 对峙时前腿往前撑、后腿往后蹬
    const brace = (hind ? -6 : 6) * a
    const top = { x: topX, y: (hind ? -60 : -58) + bob }
    const foot = { x: footX + brace + swing, y: -6 - lift }
    // 关节:后腿膝盖往前、脚跟往后,折成一个「く」;前腿肘部微微往后、手腕往前
    const along = (k: number) => topX + (foot.x - topX) * k
    const joints = hind
      ? [top, { x: along(0.35) + 4, y: -40 - lift * 0.4 + bob * 0.5 }, { x: along(0.72) - 5, y: -20 - lift * 0.7 }, foot]
      : [top, { x: along(0.35) - 3, y: -38 - lift * 0.4 + bob * 0.5 }, { x: along(0.75) + 2, y: -17 - lift * 0.8 }, foot]
    const base = remote ? mix(breed.body, breed.bodyShade, 0.75) : breed.body
    const tip = remote ? darken(breed.paw, 0.14) : breed.paw
    const ankle = 14
    const g = ctx.createLinearGradient(0, -60, 0, -4)
    g.addColorStop(0, rgba(base))
    g.addColorStop(0.35, rgba(base))
    g.addColorStop(0.95, rgba(tip))
    g.addColorStop(1, rgba(tip))
    // 圆脚掌,比脚踝大一圈,往前探一点
    ellipse(ctx, foot.x - ankle / 2 - 2, foot.y - 6.5, ankle + 8, 13)
    fill(ctx, rgba(tip))
    stroke(ctx, outline, OUTLINE_W)
    const [left, right] = limb(joints, hind ? [32, 22, 16, ankle] : [25, 19, 15, ankle])
    ctx.beginPath()
    ctx.moveTo(left[0].x, left[0].y)
    for (const p of left.slice(1)) ctx.lineTo(p.x, p.y)
    for (const p of [...right].reverse()) ctx.lineTo(p.x, p.y)
    ctx.closePath()
    fill(ctx, g)
    // 描边从肚皮往下才显出来:腿根藏在身子里,不留断口
    const edge = ctx.createLinearGradient(0, -52, 0, -42)
    edge.addColorStop(0, 'rgba(0,0,0,0)')
    edge.addColorStop(1, outline)
    for (const sideLine of [left, right]) {
      ctx.beginPath()
      polyline(ctx, sideLine)
      ctx.strokeStyle = edge
      ctx.lineWidth = OUTLINE_W
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.stroke()
    }
  }

  // 尾巴竖起来,尾尖打个弯;生气时变粗、乱甩
  const lash = sp.angry ? Math.sin(sec * 11) * 5 : Math.sin(sec * 2.6) * 4
  const tail = () => {
    ctx.beginPath()
    ctx.moveTo(-128, -88 + bob)
    ctx.bezierCurveTo(-143, -100, -146 - lash * 0.3, -134, -136 + lash * 0.6, -150)
    ctx.quadraticCurveTo(-129 + lash * 0.8, -161, -121 + lash, -151)
  }
  const tw = 13 + 5 * sp.puff
  tail()
  stroke(ctx, outline, tw + OUTLINE_W * 2)
  tail()
  stroke(ctx, rgba(breed.tail), tw)

  // 远处的两条腿
  leg(-64, -60, false, true, Math.PI)
  leg(-96, -92, true, true, 0)

  // 身子:生气时背拱起来
  const chest = { x: -32, y: -78 + 12 * a + bob }
  const back: Point[] = [
    { x: -52, y: -108 + 8 * a + bob }, { x: -72, y: -120 - 30 * a + bob },
    { x: -106, y: -118 - 26 * a + bob }, { x: -126, y: -100 + bob },
  ]
  const body = () => {
    ctx.beginPath()
    ctx.moveTo(chest.x, chest.y)
    ctx.quadraticCurveTo(-38, -98 + 10 * a + bob, back[0].x, back[0].y)
    ctx.bezierCurveTo(back[1].x, back[1].y, back[2].x, back[2].y, back[3].x, back[3].y)
    ctx.bezierCurveTo(-137, -95 + bob, -141, -76 + bob, -138, -62 + bob)
    ctx.bezierCurveTo(-136, -51 + bob, -128, -46 + bob, -118, -46 + bob)
    ctx.bezierCurveTo(-100, -43 - 3 * a + bob, -78, -43 - 3 * a + bob, -58, -46 + bob)
    ctx.bezierCurveTo(-42, -49 + bob, -31, -62 + bob, chest.x, chest.y)
    ctx.closePath()
  }
  if (sp.puff > 0.05) tuft(ctx, back, 0.36, 0.62, 3, 7 * sp.puff, rgba(breed.body), outline)
  body()
  fill(ctx, rgba(breed.body))
  ctx.save()
  body()
  ctx.clip()
  if (breed.muzzle !== null) {
    // 白肚皮只给橘白虎斑;其它品种肚子和身子同色,不画一道浅色带
    ellipse(ctx, -78, -72 + bob, 56, 40)
    fill(ctx, rgba(breed.belly))
  }
  // 肚子底下很轻的一层阴影,和坐姿那边一致
  const belly = ctx.createLinearGradient(0, -80 + bob, 0, -42 + bob)
  belly.addColorStop(0, rgba(breed.bodyShade, 0))
  belly.addColorStop(1, rgba(breed.bodyShade, 0.5))
  ctx.fillStyle = belly
  ctx.fillRect(-150, -80 + bob, 130, 40)
  if (breed.cowPatch) {
    ellipse(ctx, -130, -156 + bob, 60, 64)
    fill(ctx, rgba(breed.ear))
  }
  if (breed.stripe !== null) {
    const segs: [Point, Point][] = []
    for (let x = -116; x <= -64; x += 13) segs.push([{ x, y: -160 }, { x: x - 3, y: -94 + bob }])
    line(ctx, segs)
    stroke(ctx, rgba(breed.stripe, 0.75), 4)
  }
  ctx.restore()
  body()
  stroke(ctx, outline, OUTLINE_W)

  // 近处的两条腿
  leg(-52, -50, false, false, 0)
  leg(-114, -114, true, false, Math.PI)

  // 头:大半张脸朝着镜头,生气时压低、往前探
  ctx.translate(-33 + a, -102 + 24 * a + bob)
  ctx.rotate(0.16 * a)
  const flat = sp.angry ? 1 : 0
  const ears: [Point, Point, Point][] = [
    [{ x: -31, y: -11 }, { x: -27 - 10 * flat, y: -50 + 14 * flat }, { x: -3, y: -27 }],
    [{ x: 5, y: -28 }, { x: 23 - 11 * flat, y: -50 + 13 * flat }, { x: 31, y: -11 }],
  ]
  for (const [p0, tip, p1] of ears) {
    ctx.beginPath()
    ctx.moveTo(p0.x, p0.y)
    ctx.quadraticCurveTo(p0.x + (tip.x - p0.x) * 0.35, tip.y + (p0.y - tip.y) * 0.3, tip.x, tip.y)
    ctx.quadraticCurveTo(p1.x + (tip.x - p1.x) * 0.35, tip.y + (p1.y - tip.y) * 0.3, p1.x, p1.y)
    ctx.closePath()
    fill(ctx, rgba(breed.ear))
    stroke(ctx, outline, OUTLINE_W)
    polygon(ctx, [lerp(p0, p1, 0.25), lerp(tip, lerp(p0, p1, 0.5), 0.3), lerp(p0, p1, 0.75)])
    fill(ctx, rgba(lighten(breed.earInner, 0.12), 0.8))
  }
  const head = () => ellipse(ctx, -34, -31, 68, 62)
  head()
  fill(ctx, rgba(breed.body))
  ctx.save()
  head()
  ctx.clip()
  if (breed.mask !== null) {
    const m = ctx.createRadialGradient(9, 9, 1, 8, 6, 35)
    m.addColorStop(0, rgba(breed.mask, 0.98))
    m.addColorStop(0.45, rgba(breed.mask, 0.9))
    m.addColorStop(0.78, rgba(breed.mask, 0.3))
    m.addColorStop(1, rgba(breed.mask, 0))
    ctx.fillStyle = m
    ctx.fillRect(-34, -31, 68, 62)
  }
  if (breed.muzzle !== null) {
    ellipse(ctx, -13, 5, 44, 38)
    fill(ctx, rgba(breed.muzzle))
  }
  if (breed.cowPatch) {
    ellipse(ctx, -38, -44, 56, 38)
    fill(ctx, rgba(breed.ear))
  }
  if (breed.stripe !== null) {
    line(ctx, [[{ x: 0, y: -30 }, { x: 1, y: -19 }], [{ x: 7, y: -30 }, { x: 7, y: -18 }], [{ x: 14, y: -29 }, { x: 13, y: -19 }]])
    stroke(ctx, rgba(breed.stripe), 2.8)
  }
  ctx.restore()
  head()
  stroke(ctx, outline, OUTLINE_W)

  const gaze = { x: 0.85, y: sp.angry ? 0.3 : 0.1 }
  drawEye(ctx, { x: -7, y: -1 }, 10.5, 12, breed, gaze, 1, sp.angry ? 1 : 0)
  drawEye(ctx, { x: 18, y: -1 }, 8.5, 12, breed, gaze, 1, sp.angry ? -1 : 0)

  polygon(ctx, [{ x: 5, y: 10.5 }, { x: 11, y: 10.5 }, { x: 8, y: 14 }])
  fill(ctx, rgba(breed.nose))
  if (sp.angry) {
    // 张嘴哈气,露两颗小尖牙
    ellipse(ctx, 3.5, 15.5, 9, 7)
    fill(ctx, rgba(0x7a2633))
    stroke(ctx, faceLine(breed), 1)
    for (const x of [5.6, 9.2]) {
      polygon(ctx, [{ x: x - 1.2, y: 16 }, { x: x + 1.2, y: 16 }, { x, y: 19.2 }])
      fill(ctx, '#fff')
    }
  } else {
    ctx.beginPath()
    ctx.moveTo(8, 14)
    ctx.quadraticCurveTo(6.5, 18, 3, 17)
    ctx.moveTo(8, 14)
    ctx.quadraticCurveTo(9.5, 18, 13, 17)
    stroke(ctx, faceLine(breed), 1.1)
  }
  ctx.beginPath()
  for (let i = 0; i < 3; i++) {
    ctx.moveTo(-14, 13 + i * 2.5)
    ctx.lineTo(-39, 9 + i * 5.5)
    ctx.moveTo(27, 13 + i * 2.5)
    ctx.lineTo(44, 9 + i * 5.5)
  }
  stroke(ctx, isDark(breed) ? rgba(breed.whisker[0], breed.whisker[1]) : rgba(breed.line, 0.65), 0.9)
  ctx.restore()
}

// ---------- 装扮 ----------

function drawHat(ctx: Ctx, hat: Hat) {
  switch (hat) {
    case Hat.None:
      return
    case Hat.Beanie: {
      const dome = () => {
        ctx.beginPath()
        ctx.moveTo(110, 48)
        ctx.bezierCurveTo(112, 4, 188, 4, 190, 48)
        ctx.closePath()
      }
      dome()
      fill(ctx, rgba(0xe0574f))
      ctx.save()
      dome()
      ctx.clip()
      const ribs: [Point, Point][] = []
      for (let x = 116; x <= 184; x += 9) ribs.push([{ x, y: 8 }, { x, y: 48 }])
      line(ctx, ribs)
      stroke(ctx, rgba(0xc9433c), 1.6)
      ctx.restore()
      roundRect(ctx, { x: 105, y: 40, w: 90, h: 13 }, 6.5)
      fill(ctx, rgba(0xf4ede4))
      stroke(ctx, 'rgba(0,0,0,0.15)', 1)
      ellipse(ctx, 142, 4, 16, 16)
      fill(ctx, rgba(0xf4ede4))
      stroke(ctx, 'rgba(0,0,0,0.12)', 1)
      return
    }
    case Hat.Crown: {
      polygon(ctx, [
        { x: 132, y: 38 }, { x: 130, y: 16 }, { x: 141, y: 27 }, { x: 150, y: 10 },
        { x: 159, y: 27 }, { x: 170, y: 16 }, { x: 168, y: 38 },
      ])
      fill(ctx, rgba(0xf4c430))
      stroke(ctx, rgba(0xc99a12), 1.2)
      for (const [x, c] of [[140, 0xe0574f], [150, 0x45b4f5], [160, 0x7cc47f]]) {
        ellipse(ctx, x - 2.5, 29, 5, 5)
        fill(ctx, rgba(c))
      }
      return
    }
    case Hat.Bow: {
      const c = { x: 182, y: 40 }
      for (const side of [-1, 1]) {
        polygon(ctx, [c, { x: c.x + 15 * side, y: c.y - 10 }, { x: c.x + 15 * side, y: c.y + 10 }])
        fill(ctx, rgba(0xf27ba0))
        stroke(ctx, rgba(0xd45c83), 1.2)
      }
      ellipse(ctx, c.x - 4.5, c.y - 4.5, 9, 9)
      fill(ctx, rgba(0xd45c83))
      return
    }
    case Hat.Headphones: {
      ctx.beginPath()
      ctx.moveTo(98, 72)
      ctx.bezierCurveTo(94, 8, 206, 8, 202, 72)
      stroke(ctx, rgba(0x3b3b40), 6)
      for (const x of [88, 198]) {
        roundRect(ctx, { x, y: 58, w: 14, h: 30 }, 6)
        fill(ctx, rgba(0xf2a541))
        stroke(ctx, rgba(0x3b3b40), 2)
      }
      return
    }
    case Hat.Sunglasses: {
      for (const x of [Geo.eyeLeft.x, Geo.eyeRight.x]) {
        const lens = { x: x - 18, y: Geo.eyeLeft.y - 13, w: 36, h: 26 }
        roundRect(ctx, lens, 8)
        fill(ctx, rgba(0x1c1c1e, 0.95))
        roundRect(ctx, { x: lens.x + 6, y: lens.y + 5, w: 9, h: 3.5 }, 1.7)
        fill(ctx, 'rgba(255,255,255,0.35)')
      }
      ctx.beginPath()
      ctx.moveTo(145, 68)
      ctx.quadraticCurveTo(150, 64, 155, 68)
      stroke(ctx, rgba(0x1c1c1e), 2.4)
      return
    }
  }
}

// ---------- 键鼠 ----------

/** 画好的键盘存一份:待机时每帧只贴图,不重画六十多个键帽 */
let keyboardCache: { key: string; canvas: HTMLCanvasElement } | null = null

function drawKeyboard(ctx: Ctx, model: CatModel, now: number) {
  const pressed = !model.privacy && now < model.pressedKeyUntil ? model.pressedKey : null
  const legends = model.showLegends && !model.privacy
  const mac = model.platform === 'macos'
  const zoom = Math.abs(ctx.getTransform().a) || 1
  const kb = Geo.keyboard
  const pad = 6
  const key = `${legends}|${mac}|${zoom}`
  if (keyboardCache?.key !== key) {
    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil((kb.w + pad * 2) * zoom)
    canvas.height = Math.ceil((kb.h + pad * 2) * zoom)
    const c = canvas.getContext('2d')
    if (!c) {
      paintKeyboard(ctx, legends, mac, pressed)
      return
    }
    c.scale(zoom, zoom)
    c.translate(pad - kb.x, pad - kb.y)
    paintKeyboard(c, legends, mac, null)
    keyboardCache = { key, canvas }
  }
  ctx.drawImage(keyboardCache.canvas, kb.x - pad, kb.y - pad, kb.w + pad * 2, kb.h + pad * 2)
  if (pressed) {
    const cell = KEY_CELLS.find((k) => k.rect === pressed)
    if (cell) paintKey(ctx, cell, legends, mac, true)
  }
}

/** 上窄下宽的圆角梯形(键盘机身、定位板) */
function trapezoid(ctx: Ctx, r: Rect, radius: number) {
  const corners = [
    { x: projectX(r.x, r.y), y: r.y }, { x: projectX(r.x + r.w, r.y), y: r.y },
    { x: projectX(r.x + r.w, r.y + r.h), y: r.y + r.h }, { x: projectX(r.x, r.y + r.h), y: r.y + r.h },
  ]
  ctx.beginPath()
  ctx.moveTo((corners[0].x + corners[1].x) / 2, corners[0].y)
  for (let i = 1; i <= 4; i++) {
    const c = corners[i % 4]
    const next = corners[(i + 1) % 4]
    ctx.arcTo(c.x, c.y, next.x, next.y, radius)
  }
  ctx.closePath()
}

const PLATE = 0xb3a892

function paintKeyboard(ctx: Ctx, legends: boolean, mac: boolean, pressed: Rect | null) {
  const kb = Geo.keyboard
  // 机身:底下露出一道厚边
  trapezoid(ctx, { ...kb, h: kb.h + 4 }, 9)
  fill(ctx, rgba(0x141416))
  const shell = ctx.createLinearGradient(0, kb.y, 0, kb.y + kb.h)
  shell.addColorStop(0, rgba(0x3a3a40))
  shell.addColorStop(1, rgba(0x25252a))
  trapezoid(ctx, kb, 9)
  fill(ctx, shell)
  trapezoid(ctx, { x: kb.x + 4, y: kb.y + 4, w: kb.w - 8, h: kb.h - 8 }, 5)
  fill(ctx, rgba(PLATE))
  for (const cell of KEY_CELLS) paintKey(ctx, cell, legends, mac, pressed === cell.rect)
}

function paintKey(ctx: Ctx, cell: KeyCell, legends: boolean, mac: boolean, down: boolean) {
  const base = down ? 0xffd45c : cell.accent ? 0xf2a541 : 0xf7f2ea
  const r = cell.rect
  const cx = midX(Geo.keyboard)
  ctx.save()
  // 这一排整体横向缩一点,拼出近大远小
  ctx.translate(cx, 0)
  ctx.scale(rowScale(midY(r)), 1)
  ctx.translate(-cx, 0)
  // 按下的键是叠在缓存图上画的,先用定位板的颜色盖掉原来那颗
  roundRect(ctx, { ...r, y: r.y + (down ? 0 : 1.4), h: r.h + (down ? 1.4 : 0) }, 2.4)
  fill(ctx, rgba(down ? PLATE : darken(base, 0.26)))
  const top = { ...r, y: r.y + (down ? 1.4 : 0), h: r.h - (down ? 0 : 0.4) }
  const face = ctx.createLinearGradient(0, top.y, 0, top.y + top.h)
  face.addColorStop(0, rgba(lighten(base, 0.4)))
  face.addColorStop(1, rgba(base))
  roundRect(ctx, top, 2.4)
  fill(ctx, face)
  if (legends && cell.legend) {
    const label = mac ? cell.legend.mac : cell.legend.win
    text(ctx, label, top.x + top.w / 2, top.y + top.h / 2 + 0.3, label.length > 2 ? 4.2 : 5.5, rgba(darken(base, 0.6)))
  }
  ctx.restore()
}

function drawMouse(ctx: Ctx, model: CatModel, now: number) {
  const c = { x: Geo.mouse.x + model.mouseOffset.x, y: Geo.mouse.y + model.mouseOffset.y }
  const r = { x: -14, y: -19, w: 28, h: 38 }
  ctx.save()
  ctx.translate(c.x, c.y)
  // 斜着摆,像随手放在键盘边上
  ctx.rotate(0.38)
  ellipse(ctx, r.x + 1.5, r.y + 3, r.w, r.h)
  fill(ctx, 'rgba(60,40,20,0.16)')
  const shell = ctx.createLinearGradient(r.x, r.y, r.x + r.w, r.y + r.h)
  shell.addColorStop(0, rgba(0xfffdf8))
  shell.addColorStop(1, rgba(0xe4ddd1))
  ellipse(ctx, r.x, r.y, r.w, r.h)
  fill(ctx, shell)
  if (now < model.mouseClickUntil) {
    ctx.save()
    ellipse(ctx, r.x, r.y, r.w, r.h)
    ctx.clip()
    ctx.fillStyle = rgba(0xd6cdbf)
    ctx.fillRect(r.x, r.y, r.w / 2, r.h / 2 - 3)
    ctx.restore()
  }
  ellipse(ctx, r.x, r.y, r.w, r.h)
  stroke(ctx, rgba(0x8f877c), 1.2)
  line(ctx, [[{ x: 0, y: r.y + 1 }, { x: 0, y: -3 }], [{ x: r.x + 2, y: -3 }, { x: r.x + r.w - 2, y: -3 }]])
  stroke(ctx, rgba(0xb3aa9d), 1)
  roundRect(ctx, { x: -2.6, y: r.y + 6, w: 5.2, h: 9 }, 2.6)
  fill(ctx, rgba(0xf2a541))
  stroke(ctx, rgba(0xb9781f), 0.8)
  ctx.restore()
}

// ---------- 特效与文字 ----------

/** 换班时的漫画符号:旧猫发现来者时的惊叹号,对峙时两个脑袋上方的怒气 */
function drawShiftMarks(ctx: Ctx, model: CatModel, now: number) {
  const s = model.shift
  if (!s) return
  const t = now - s.start
  if (t >= 120 && t < SHIFT.notice + 260) {
    const pop = easeOut(clamp01((t - 120) / 140))
    ctx.save()
    ctx.globalAlpha = clamp01((SHIFT.notice + 260 - t) / 160)
    ctx.translate(212, 66)
    ctx.scale(pop, pop)
    ctx.rotate(0.2)
    text(ctx, '!', 0, 0, 30, rgba(0xe0574f), 800)
    ctx.restore()
  }
  if (t < SHIFT.enterEnd || t >= SHIFT.standoffEnd) return
  const sec = t / 1000
  const pulse = 1 + 0.16 * Math.sin(sec * 14)
  const y = Geo.ground - 146
  // 怒气符号:四道弯钩围成一圈
  ctx.save()
  ctx.translate(STANDOFF_X, y)
  ctx.scale(pulse, pulse)
  ctx.beginPath()
  for (let i = 0; i < 4; i++) {
    const a = (Math.PI / 2) * i + Math.PI / 4
    const c = { x: Math.cos(a) * 4.5, y: Math.sin(a) * 4.5 }
    const tangent = { x: -Math.sin(a) * 6, y: Math.cos(a) * 6 }
    const out = { x: Math.cos(a) * 7, y: Math.sin(a) * 7 }
    ctx.moveTo(c.x + tangent.x + out.x, c.y + tangent.y + out.y)
    ctx.quadraticCurveTo(c.x, c.y, c.x - tangent.x + out.x, c.y - tangent.y + out.y)
  }
  stroke(ctx, rgba(0xe0574f), 3)
  ctx.restore()
  // 两只猫之间迸出来的火花
  ctx.save()
  ctx.globalAlpha = 0.45 + 0.55 * Math.abs(Math.sin(sec * 9))
  line(ctx, [
    [{ x: STANDOFF_X - 11, y: y + 26 }, { x: STANDOFF_X - 18, y: y + 18 }],
    [{ x: STANDOFF_X + 11, y: y + 26 }, { x: STANDOFF_X + 18, y: y + 18 }],
    [{ x: STANDOFF_X, y: y + 23 }, { x: STANDOFF_X, y: y + 15 }],
  ])
  stroke(ctx, rgba(0xe0574f), 2.5)
  ctx.restore()
}

function drawCounter(ctx: Ctx, model: CatModel) {
  if (!model.showCounter) return
  const kb = Geo.keyboard
  text(ctx, `今日 ${model.counter.toLocaleString('en-US')} 下`, kb.x + kb.w / 2, kb.y + kb.h + 11, 10, rgba(0x8a8075), 500)
}

function drawKeycaps(ctx: Ctx, model: CatModel, now: number) {
  for (const cap of model.keycaps) {
    const age = now - cap.born
    if (age < 0 || age >= KEYCAP_MS) continue
    const p = age / KEYCAP_MS
    const c = { x: cap.origin.x + Math.sin(p * Math.PI) * 6, y: cap.origin.y - 14 - p * 72 }
    const wide = cap.text.length > 1
    const size = wide ? 32 : 24
    const r = { x: c.x - size / 2, y: c.y - 12, w: size, h: 24 }
    ctx.save()
    ctx.globalAlpha = 1 - p * p
    roundRect(ctx, { ...r, y: r.y + 3 }, 6)
    fill(ctx, rgba(0xb8b0a3))
    roundRect(ctx, r, 6)
    fill(ctx, rgba(0xfffdf8))
    stroke(ctx, rgba(0xc9c1b4), 1)
    text(ctx, cap.text, c.x, c.y + 0.5, wide ? 10 : 13, rgba(0x2f2a26), 700)
    ctx.restore()
  }
}

/** 右上角的小状态签:「Claude 干活中…」/「Claude 等你确认 · Bash」;等确认时脑袋旁边还有一个跳动的感叹号 */
function drawAgentBadge(ctx: Ctx, model: CatModel, now: number) {
  const a = model.agent
  if (a.state === 'idle' || model.shift) return
  // 气泡在说同一件事时先不画状态签,免得叠在一起
  const b = model.bubble
  const talking = b !== null && now >= b.start && now < b.until
  const waiting = a.state === 'waiting'
  const dots = '·'.repeat(1 + (Math.floor(now / 400) % 3))
  const detail = waiting && a.detail && !model.privacy ? ` · ${a.detail}` : ''
  const count = a.sessions > 1 ? ` ×${a.sessions}` : ''
  const label = waiting ? `${agentName(a.source)} 等你确认${detail}${count}` : `${agentName(a.source)} 干活中${count} ${dots}`
  if (!talking) drawAgentPill(ctx, label, waiting, now)
  if (waiting) {
    const pop = 1 + 0.15 * Math.sin(now / 160)
    ctx.save()
    ctx.translate(214, 70)
    ctx.scale(pop, pop)
    ctx.rotate(0.18)
    text(ctx, '!', 0, 0, 30, rgba(0xe0574f), 800)
    ctx.restore()
  }
}

function drawAgentPill(ctx: Ctx, label: string, waiting: boolean, now: number) {
  ctx.save()
  ctx.font = `600 10px ${FONT}`
  const w = Math.min(ctx.measureText(label).width + 26, STAGE.w - 16)
  const box = { x: STAGE.w - 8 - w, y: 8, w, h: 20 }
  roundRect(ctx, box, 10)
  fill(ctx, waiting ? rgba(0xe0574f) : 'rgba(58,46,40,0.78)')
  ellipse(ctx, box.x + 7, box.y + 7, 6, 6)
  fill(ctx, waiting ? '#fff' : rgba(0x7cd992, 0.6 + 0.4 * Math.abs(Math.sin(now / 300))))
  ctx.beginPath()
  ctx.rect(box.x, box.y, box.w - 6, box.h)
  ctx.clip()
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#fff'
  ctx.fillText(label, box.x + 16, box.y + box.h / 2 + 0.5)
  ctx.restore()
}

/** 睡着时(暂停同步,或键鼠太久没动静)头顶飘 z */
function drawSnooze(ctx: Ctx, model: CatModel, now: number) {
  if (model.shift || model.agent.state !== 'idle' || !(model.paused || model.drowsy(now))) return
  const cycle = 2600
  ;[10, 13, 16].forEach((size, i) => {
    const u = ((now + i * (cycle / 3)) % cycle) / cycle
    ctx.save()
    ctx.globalAlpha = Math.sin(Math.PI * u)
    text(ctx, 'z', 196 + u * 30 + Math.sin(u * Math.PI * 2) * 3, 78 - u * 34, size, rgba(0x8a9bb0), 700)
    ctx.restore()
  })
}

/** 按字切行(中文没有空格,不能按词换行) */
function wrap(ctx: Ctx, s: string, max: number): string[] {
  const lines: string[] = []
  let cur = ''
  for (const ch of s) {
    if (ctx.measureText(cur + ch).width > max && cur) {
      lines.push(cur)
      cur = ch
    } else {
      cur += ch
    }
  }
  if (cur) lines.push(cur)
  return lines
}

function drawBubble(ctx: Ctx, model: CatModel, now: number) {
  const b = model.bubble
  if (!b || now < b.start || now >= b.until) return
  const alpha = Math.min(clamp01((now - b.start) / 200), clamp01((b.until - now) / 300))
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.font = `500 12px ${FONT}`
  const lines = wrap(ctx, b.text, 250)
  const w = Math.max(...lines.map((l) => ctx.measureText(l).width))
  const lh = 16
  const box = { x: (STAGE.w - w) / 2 - 10, y: 4, w: w + 20, h: lines.length * lh + 10 }
  roundRect(ctx, { ...box, y: box.y + 2 }, 10)
  fill(ctx, 'rgba(0,0,0,0.08)')
  roundRect(ctx, box, 10)
  fill(ctx, rgba(0xfffdf8))
  stroke(ctx, rgba(0xd8cdbf), 1)
  lines.forEach((l, i) => text(ctx, l, STAGE.w / 2, box.y + 5 + lh / 2 + i * lh, 12, rgba(0x3a2e28), 500))
  ctx.restore()
}
