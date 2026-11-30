import { breedAt, Hat, rgba, type Breed } from './breeds'
import { Geo, KEY_CELLS, STAGE, type Point, type Rect } from './geo'
import { BLINK_MS, CatModel, KEYCAP_MS, SHIFT } from './model'

type Ctx = CanvasRenderingContext2D

const FONT = `-apple-system, "PingFang SC", "Segoe UI", "Microsoft YaHei", sans-serif`

/** 正面坐着打字的猫这一帧的姿态 */
interface Pose {
  dx: number
  dy: number
  /** 整体缩放(换班落座时从小到大) */
  scale: number
  eyesClosed: boolean
  look: Point
  leftPaw: Point
  rightPaw: Point
  leftShoulder: Point
}

/** 换班时侧身站着的猫 */
interface SidePose {
  /** 局部坐标原点在屏幕上的 x */
  x: number
  dy: number
  facingRight: boolean
  scale: number
  /** 绕脚下歪身子的角度(弧度) */
  tilt: number
  /** 炸毛程度 0...1 */
  puff: number
  angry: boolean
}

type Actor = { kind: 'front'; breed: Breed; pose: Pose } | { kind: 'side'; breed: Breed; pose: SidePose }

const pose = (over: Partial<Pose> = {}): Pose => ({
  dx: 0, dy: 0, scale: 1, eyesClosed: false,
  look: { x: 0, y: 0 }, leftPaw: Geo.leftRest, rightPaw: Geo.rightRest, leftShoulder: Geo.leftShoulder,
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
const OUTLINE_W = 1.4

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

/** 小脑袋:宽脸颊、窄下巴 */
const HEAD: [Point, Seg[]] = [
  { x: 0, y: 44 },
  [
    { c1: { x: 22, y: 44 }, c2: { x: 37, y: 52 }, p: { x: 42, y: 66 } },
    { c1: { x: 47, y: 79 }, c2: { x: 47, y: 92 }, p: { x: 41, y: 102 } },
    { c1: { x: 34, y: 112 }, c2: { x: 19, y: 117 }, p: { x: 0, y: 117 } },
  ],
]
/** 修长的坐姿:细脖子、往下逐渐变宽的臀部 */
const BODY: [Point, Seg[]] = [
  { x: 0, y: 92 },
  [
    { c1: { x: 20, y: 92 }, c2: { x: 33, y: 104 }, p: { x: 37, y: 124 } },
    { c1: { x: 41, y: 148 }, c2: { x: 50, y: 172 }, p: { x: 58, y: 202 } },
    { c1: { x: 66, y: 232 }, c2: { x: 67, y: 256 }, p: { x: 61, y: 276 } },
    { p: { x: 0, y: 276 } },
  ],
]

// ---------- 场景 ----------

/** 画整个场景:猫(换班时两只侧身对峙)、键盘、鼠标、飘起来的键帽、对话气泡 */
export function drawScene(ctx: Ctx, model: CatModel, now: number) {
  ctx.clearRect(0, 0, STAGE.w, STAGE.h)
  drawShadow(ctx)
  const actors = cast(model, now)
  for (const a of actors) {
    if (a.kind === 'side') drawStanding(ctx, a.breed, a.pose, now)
    else withPose(ctx, a.pose, () => drawSeated(ctx, a.breed, model.hat, a.pose, now))
  }
  drawKeyboard(ctx, model, now)
  drawMouse(ctx, model, now)
  for (const a of actors) {
    if (a.kind === 'front') withPose(ctx, a.pose, () => drawLegs(ctx, a.breed, a.pose))
  }
  drawStandoffMarks(ctx, model, now)
  drawCounter(ctx, model)
  drawKeycaps(ctx, model, now)
  drawSnooze(ctx, model)
  drawBubble(ctx, model, now)
}

/** 只画一只猫的头和上半身(设置页的品种头像用) */
export function drawPortrait(ctx: Ctx, breed: Breed, hat: Hat, width: number, height: number) {
  const crop = { x: 84, y: 0, w: 132, h: 160 }
  const s = Math.min(width / crop.w, height / crop.h)
  ctx.save()
  ctx.clearRect(0, 0, width, height)
  ctx.translate((width - crop.w * s) / 2, (height - crop.h * s) / 2)
  ctx.scale(s, s)
  ctx.translate(-crop.x, -crop.y)
  const p = pose()
  drawSeated(ctx, breed, hat, p, 0)
  drawLegs(ctx, breed, p)
  ctx.restore()
}

function withPose(ctx: Ctx, p: Pose, draw: () => void) {
  ctx.save()
  ctx.translate(p.dx, p.dy)
  ctx.translate(Geo.pivot.x, Geo.pivot.y)
  ctx.scale(p.scale, p.scale)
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

/** 这一帧台上有谁、什么姿态 */
function cast(model: CatModel, now: number): Actor[] {
  const s = model.shift
  if (!s) return [{ kind: 'front', breed: model.breed, pose: workingPose(model, now) }]
  const t = now - s.start
  const scale = 0.74
  // 两只猫鼻尖对鼻尖:侧身猫的鼻尖在局部 x≈224
  const nose = 224 * scale
  const newX = 147 - nose
  const oldX = 153 + nose
  const hop = -Math.abs(Math.sin((t / 1000) * Math.PI * 5)) * 6
  const side = (over: Partial<SidePose>): SidePose => ({
    x: 0, dy: 0, facingRight: true, scale, tilt: 0, puff: 0, angry: false, ...over,
  })

  if (t < SHIFT.enterEnd) {
    const e = easeOut(t / SHIFT.enterEnd)
    return [
      { kind: 'side', breed: breedAt(s.from), pose: side({ x: oldX, facingRight: false, puff: e * 0.4 }) },
      { kind: 'side', breed: breedAt(s.to), pose: side({ x: newX - 320 * (1 - e), dy: hop }) },
    ]
  }
  if (t < SHIFT.standoffEnd) {
    const k = clamp01((t - SHIFT.enterEnd) / 250)
    const shake = Math.sin((t / 1000) * 46) * 1.2 * k
    return [
      { kind: 'side', breed: breedAt(s.from), pose: side({ x: oldX + shake, facingRight: false, tilt: -0.06 * k, puff: k, angry: true }) },
      { kind: 'side', breed: breedAt(s.to), pose: side({ x: newX - shake, tilt: 0.06 * k, puff: k, angry: true }) },
    ]
  }
  if (t < SHIFT.exitEnd) {
    // 旧猫掉头往右走掉,新猫原地消气
    const e = easeIn((t - SHIFT.standoffEnd) / (SHIFT.exitEnd - SHIFT.standoffEnd))
    const relax = 1 - clamp01((t - SHIFT.standoffEnd) / 300)
    return [
      { kind: 'side', breed: breedAt(s.from), pose: side({ x: 150 - 40 * scale + 340 * e, dy: hop, puff: relax * 0.5 }) },
      { kind: 'side', breed: breedAt(s.to), pose: side({ x: newX, puff: relax, angry: relax > 0.5 }) },
    ]
  }
  // 新猫坐到键盘前
  const e = easeOut(clamp01((t - SHIFT.exitEnd) / (SHIFT.total - SHIFT.exitEnd)))
  return [{ kind: 'front', breed: breedAt(s.to), pose: pose({ dx: -50 * (1 - e), scale: 0.9 + 0.1 * e }) }]
}

function workingPose(model: CatModel, now: number): Pose {
  const p = pose({ look: model.look })
  p.eyesClosed = model.paused || (now >= model.blinkAt && now - model.blinkAt < BLINK_MS)
  if (now < model.rightPressUntil) p.rightPaw = model.rightPress
  if (now < model.mouseActiveUntil) {
    const click = now < model.mouseClickUntil ? 2 : 0
    p.leftPaw = { x: Geo.mouse.x + model.mouseOffset.x + 2, y: Geo.mouse.y + model.mouseOffset.y - 8 + click }
    p.leftShoulder = Geo.leftShoulderOnMouse
  } else if (now < model.leftPressUntil) {
    p.leftPaw = model.leftPress
  }
  return p
}

// ---------- 正面坐着的猫 ----------

function drawSeated(ctx: Ctx, breed: Breed, hat: Hat, p: Pose, now: number) {
  drawTail(ctx, breed, now)
  drawBody(ctx, breed)
  drawEars(ctx, breed)
  drawHead(ctx, breed, p)
  drawHat(ctx, hat)
}

function drawTail(ctx: Ctx, breed: Breed, now: number) {
  const sway = Math.sin((now / 1000) * 2) * 5
  const path = () => {
    ctx.beginPath()
    ctx.moveTo(196, 262)
    ctx.bezierCurveTo(232, 268, 250, 248, 256, 230)
    ctx.bezierCurveTo(260 + sway * 0.3, 216, 270 + sway, 208 - sway * 0.4, 284 + sway, 212 - sway * 0.6)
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

function drawBody(ctx: Ctx, breed: Breed) {
  const body = () => symmetric(ctx, 150, ...BODY)
  const g = ctx.createLinearGradient(0, 100, 0, 276)
  g.addColorStop(0, rgba(breed.body))
  g.addColorStop(0.7, rgba(breed.body))
  g.addColorStop(1, rgba(mix(breed.body, breed.bodyShade, 0.8)))
  body()
  fill(ctx, g)

  ctx.save()
  body()
  ctx.clip()
  // 胸口一片浅色
  const bib = ctx.createRadialGradient(150, 150, 2, 150, 158, 38)
  bib.addColorStop(0, rgba(breed.belly, breed.muzzle === null ? 0.85 : 1))
  bib.addColorStop(0.7, rgba(breed.belly, breed.muzzle === null ? 0.45 : 0.9))
  bib.addColorStop(1, rgba(breed.belly, 0))
  ctx.fillStyle = bib
  ctx.fillRect(100, 100, 100, 120)
  // 两侧臀部的暗部,让坐姿有体积
  for (const sign of [-1, 1]) {
    const x = 150 + sign * 52
    const h = ctx.createRadialGradient(x, 250, 4, x, 246, 40)
    h.addColorStop(0, rgba(breed.bodyShade, 0.55))
    h.addColorStop(1, rgba(breed.bodyShade, 0))
    ctx.fillStyle = h
    ctx.fillRect(x - 44, 200, 88, 80)
  }
  if (breed.cowPatch) {
    ellipse(ctx, 92, 196, 40, 44)
    fill(ctx, rgba(breed.ear))
    ellipse(ctx, 168, 120, 30, 28)
    fill(ctx, rgba(breed.ear))
  }
  if (breed.stripe !== null) {
    const segs: [Point, Point][] = []
    for (let y = 150; y <= 250; y += 17) {
      const w = 40 + (y - 150) * 0.2
      segs.push([{ x: 150 - w - 10, y }, { x: 150 - w + 6, y: y + 5 }], [{ x: 150 + w + 10, y }, { x: 150 + w - 6, y: y + 5 }])
    }
    line(ctx, segs)
    stroke(ctx, rgba(breed.stripe, 0.75), 4)
  }
  ctx.restore()

  body()
  stroke(ctx, outlineOf(breed), OUTLINE_W)
  // 大腿的轮廓线
  ctx.beginPath()
  for (const sign of [-1, 1]) {
    ctx.moveTo(150 + sign * 44, 212)
    ctx.bezierCurveTo(150 + sign * 30, 228, 150 + sign * 30, 256, 150 + sign * 40, 276)
  }
  stroke(ctx, outlineOf(breed), OUTLINE_W)
}

function drawEars(ctx: Ctx, breed: Breed) {
  for (const sign of [-1, 1]) {
    const x = (dx: number) => 150 + dx * sign
    ctx.beginPath()
    ctx.moveTo(x(13), 54)
    ctx.bezierCurveTo(x(19), 40, x(26), 22, x(33), 7)
    ctx.bezierCurveTo(x(38), 20, x(44), 42, x(45), 72)
    ctx.closePath()
    fill(ctx, rgba(breed.ear))
    stroke(ctx, outlineOf(breed), OUTLINE_W)
    const g = ctx.createLinearGradient(0, 14, 0, 64)
    g.addColorStop(0, rgba(breed.earInner, 0.5))
    g.addColorStop(1, rgba(lighten(breed.earInner, 0.2)))
    ctx.beginPath()
    ctx.moveTo(x(19), 54)
    ctx.bezierCurveTo(x(23), 42, x(28), 28, x(33), 17)
    ctx.bezierCurveTo(x(37), 30, x(40), 46, x(40), 64)
    ctx.closePath()
    fill(ctx, g)
  }
}

function drawHead(ctx: Ctx, breed: Breed, p: Pose) {
  const head = () => symmetric(ctx, 150, ...HEAD)
  const g = ctx.createRadialGradient(144, 64, 4, 150, 80, 52)
  g.addColorStop(0, rgba(lighten(breed.body, 0.06)))
  g.addColorStop(0.7, rgba(breed.body))
  g.addColorStop(1, rgba(mix(breed.body, breed.bodyShade, 0.5)))
  head()
  fill(ctx, g)

  ctx.save()
  head()
  ctx.clip()
  if (breed.mask !== null) {
    // 暹罗面罩:鼻子最深,往外晕开盖住两只眼睛
    const m = ctx.createRadialGradient(150, 92, 2, 150, 86, 40)
    m.addColorStop(0, rgba(breed.mask, 0.98))
    m.addColorStop(0.45, rgba(breed.mask, 0.85))
    m.addColorStop(0.8, rgba(breed.mask, 0.25))
    m.addColorStop(1, rgba(breed.mask, 0))
    ctx.fillStyle = m
    ctx.fillRect(100, 40, 100, 80)
  }
  if (breed.muzzle !== null) {
    ctx.beginPath()
    ctx.moveTo(150, 76)
    ctx.bezierCurveTo(142, 77, 137, 86, 132, 96)
    ctx.bezierCurveTo(127, 106, 120, 113, 112, 118)
    ctx.lineTo(188, 118)
    ctx.bezierCurveTo(180, 113, 173, 106, 168, 96)
    ctx.bezierCurveTo(163, 86, 158, 77, 150, 76)
    fill(ctx, rgba(breed.muzzle))
  }
  if (breed.cowPatch) {
    ellipse(ctx, 150, 30, 50, 46)
    fill(ctx, rgba(breed.ear))
  }
  if (breed.stripe !== null) {
    line(ctx, [
      [{ x: 143, y: 47 }, { x: 145, y: 58 }],
      [{ x: 150, y: 46 }, { x: 150, y: 59 }],
      [{ x: 157, y: 47 }, { x: 155, y: 58 }],
      [{ x: 106, y: 80 }, { x: 116, y: 83 }],
      [{ x: 194, y: 80 }, { x: 184, y: 83 }],
    ])
    stroke(ctx, rgba(breed.stripe), 3.2)
  }
  if (breed.mask === null && !isDark(breed)) {
    for (const x of [124, 176]) {
      const b = ctx.createRadialGradient(x, 98, 0, x, 98, 9)
      b.addColorStop(0, rgba(0xff8fa3, 0.3))
      b.addColorStop(1, rgba(0xff8fa3, 0))
      ctx.fillStyle = b
      ctx.fillRect(x - 10, 88, 20, 20)
    }
  }
  ctx.restore()
  head()
  stroke(ctx, outlineOf(breed), OUTLINE_W)

  drawEye(ctx, Geo.eyeLeft, p, breed)
  drawEye(ctx, Geo.eyeRight, p, breed)

  // 小鼻子 + 小嘴
  ctx.beginPath()
  ctx.moveTo(146.5, 92)
  ctx.quadraticCurveTo(150, 90.5, 153.5, 92)
  ctx.quadraticCurveTo(152.5, 95, 150, 96.5)
  ctx.quadraticCurveTo(147.5, 95, 146.5, 92)
  fill(ctx, rgba(breed.nose))
  ctx.beginPath()
  ctx.moveTo(150, 96.5)
  ctx.lineTo(150, 98.5)
  ctx.moveTo(150, 98.5)
  ctx.quadraticCurveTo(148.5, 101.5, 145.5, 100.5)
  ctx.moveTo(150, 98.5)
  ctx.quadraticCurveTo(151.5, 101.5, 154.5, 100.5)
  stroke(ctx, rgba(breed.line, 0.9), 1.1)

  // 胡须:细长,伸出脸外
  ctx.beginPath()
  for (const [y0, y1] of [[94, 88], [97, 96], [100, 104]]) {
    ctx.moveTo(140, y0)
    ctx.quadraticCurveTo(120, y0 - 1, 98, y1)
    ctx.moveTo(160, y0)
    ctx.quadraticCurveTo(180, y0 - 1, 202, y1)
  }
  stroke(ctx, rgba(breed.whisker[0], Math.min(1, breed.whisker[1] + 0.15)), 0.8)
}

function drawEye(ctx: Ctx, c: Point, p: Pose, breed: Breed) {
  const r = 11.5
  if (p.eyesClosed) {
    ctx.beginPath()
    ctx.moveTo(c.x - r, c.y + 1)
    ctx.quadraticCurveTo(c.x, c.y + 7, c.x + r, c.y + 1)
    stroke(ctx, isDark(breed) ? rgba(breed.eye, 0.9) : rgba(breed.line), 2)
    return
  }
  const iris = ctx.createRadialGradient(c.x, c.y + 4, 1, c.x, c.y, r)
  iris.addColorStop(0, rgba(lighten(breed.eye, 0.4)))
  iris.addColorStop(0.7, rgba(breed.eye))
  iris.addColorStop(1, rgba(darken(breed.eye, 0.15)))
  ellipse(ctx, c.x - r, c.y - r, r * 2, r * 2)
  fill(ctx, iris)
  stroke(ctx, rgba(darken(breed.eye, 0.6), 0.9), 1.3)
  // 圆瞳孔,跟着光标走
  const pupil = { x: c.x + p.look.x * 3.5, y: c.y + p.look.y * 3.5 }
  ellipse(ctx, pupil.x - 5.5, pupil.y - 6.5, 11, 13)
  fill(ctx, '#141110')
  ellipse(ctx, pupil.x - 4.5, pupil.y - 5, 4.2, 4.2)
  fill(ctx, '#fff')
  ellipse(ctx, pupil.x + 1.8, pupil.y + 2.4, 1.8, 1.8)
  fill(ctx, 'rgba(255,255,255,0.8)')
}

/** 前腿:从胸口伸到爪子,爪子搭在键盘上;暹罗这种重点色越往下越深 */
function drawLegs(ctx: Ctx, breed: Breed, p: Pose) {
  const outline = outlineOf(breed)
  for (const [s, paw] of [
    [p.leftShoulder, p.leftPaw],
    [Geo.rightShoulder, p.rightPaw],
  ] as [Point, Point][]) {
    const dx = paw.x - s.x
    const dy = paw.y - s.y
    const len = Math.max(1, Math.hypot(dx, dy))
    const n = { x: -dy / len, y: dx / len }
    const ws = 13.5
    const wp = 11
    const a = { x: s.x + n.x * ws, y: s.y + n.y * ws }
    const b = { x: paw.x + n.x * wp, y: paw.y + n.y * wp }
    const c = { x: paw.x - n.x * wp, y: paw.y - n.y * wp }
    const d = { x: s.x - n.x * ws, y: s.y - n.y * ws }
    const g = ctx.createLinearGradient(s.x, s.y, paw.x, paw.y)
    g.addColorStop(0, rgba(breed.body, 0))
    g.addColorStop(0.22, rgba(breed.body))
    g.addColorStop(0.45, rgba(breed.body))
    g.addColorStop(1, rgba(breed.paw))
    polygon(ctx, [a, b, c, d])
    fill(ctx, g)
    // 腿的两侧轮廓从肩膀处渐渐显出来,和身体连成一体,不留一道横向的断口
    const edge = ctx.createLinearGradient(s.x, s.y, paw.x, paw.y)
    edge.addColorStop(0, 'rgba(0,0,0,0)')
    edge.addColorStop(0.3, outline)
    edge.addColorStop(1, outline)
    line(ctx, [[a, b], [d, c]])
    ctx.strokeStyle = edge
    ctx.lineWidth = OUTLINE_W
    ctx.lineCap = 'round'
    ctx.stroke()
    // 圆爪子
    ellipse(ctx, paw.x - 12.5, paw.y - 7, 25, 14)
    fill(ctx, rgba(breed.paw))
    stroke(ctx, outline, OUTLINE_W)
    ctx.beginPath()
    for (const t of [-4, 4]) {
      ctx.moveTo(paw.x + t, paw.y + 6.5)
      ctx.lineTo(paw.x + t * 0.9, paw.y + 3)
    }
    stroke(ctx, outline, 1)
  }
}

// ---------- 换班时侧身站着的猫 ----------

/**
 * 局部坐标:面朝右,地面 y=262,身长约 x 40…228。
 * 弓背、四条腿、翘尾巴;生气时耳朵往后压、眯眼、张嘴哈气、背上和尾巴炸毛
 */
function drawStanding(ctx: Ctx, breed: Breed, sp: SidePose, now: number) {
  const ground = 262
  const outline = outlineOf(breed)
  ctx.save()
  ctx.translate(sp.x, sp.dy)
  ctx.translate(0, ground)
  ctx.rotate(sp.facingRight ? sp.tilt : -sp.tilt)
  ctx.scale(sp.facingRight ? sp.scale : -sp.scale, sp.scale)
  ctx.translate(0, -ground)

  // 尾巴竖起来
  const tailSway = Math.sin((now / 1000) * 3) * 4 * (1 - sp.puff)
  const tail = () => {
    ctx.beginPath()
    ctx.moveTo(58, 160)
    ctx.bezierCurveTo(30, 140, 24, 96, 38 + tailSway, 64)
    ctx.bezierCurveTo(44 + tailSway, 50, 54 + tailSway, 46, 56 + tailSway, 56)
  }
  const tw = 14 + 10 * sp.puff
  if (sp.puff > 0) {
    tail()
    ctx.setLineDash([2, 2.5])
    stroke(ctx, rgba(breed.tail, 0.9), tw + 8)
    ctx.setLineDash([])
  }
  tail()
  stroke(ctx, outline, tw + OUTLINE_W * 2)
  tail()
  stroke(ctx, rgba(breed.tail), tw)

  const leg = (top: Point, foot: Point, far: boolean) => {
    const g = ctx.createLinearGradient(0, top.y, 0, foot.y)
    const base = far ? mix(breed.body, breed.bodyShade, 0.6) : breed.body
    g.addColorStop(0, rgba(base))
    g.addColorStop(0.4, rgba(base))
    g.addColorStop(1, rgba(far ? darken(breed.paw, 0.1) : breed.paw))
    polygon(ctx, [
      { x: top.x - 8, y: top.y },
      { x: top.x + 8, y: top.y },
      { x: foot.x + 7, y: foot.y - 4 },
      { x: foot.x - 7, y: foot.y - 4 },
    ])
    fill(ctx, g)
    line(ctx, [[{ x: top.x - 8, y: top.y }, { x: foot.x - 7, y: foot.y - 4 }], [{ x: top.x + 8, y: top.y }, { x: foot.x + 7, y: foot.y - 4 }]])
    stroke(ctx, outline, OUTLINE_W)
    ellipse(ctx, foot.x - 9, foot.y - 7, 20, 9)
    fill(ctx, rgba(far ? darken(breed.paw, 0.1) : breed.paw))
    stroke(ctx, outline, OUTLINE_W)
  }
  leg({ x: 80, y: 176 }, { x: 74, y: ground }, true)
  leg({ x: 152, y: 178 }, { x: 160, y: ground }, true)

  // 弓起来的背
  const body = () => {
    ctx.beginPath()
    ctx.moveTo(58, 170)
    ctx.bezierCurveTo(50, 122, 84, 80 - 6 * sp.puff, 118, 78 - 6 * sp.puff)
    ctx.bezierCurveTo(150, 76 - 6 * sp.puff, 170, 100, 176, 128)
    ctx.bezierCurveTo(180, 156, 170, 182, 154, 188)
    ctx.bezierCurveTo(124, 194, 88, 192, 68, 186)
    ctx.bezierCurveTo(58, 182, 56, 176, 58, 170)
    ctx.closePath()
  }
  if (sp.puff > 0) {
    body()
    ctx.setLineDash([2, 2.6])
    stroke(ctx, rgba(breed.body), 9 * sp.puff)
    ctx.setLineDash([])
  }
  const bg = ctx.createLinearGradient(0, 78, 0, 192)
  bg.addColorStop(0, rgba(breed.body))
  bg.addColorStop(1, rgba(mix(breed.body, breed.bodyShade, 0.8)))
  body()
  fill(ctx, bg)
  ctx.save()
  body()
  ctx.clip()
  ellipse(ctx, 120, 168, 60, 34)
  fill(ctx, rgba(breed.belly, breed.muzzle === null ? 0.5 : 0.95))
  if (breed.cowPatch) {
    ellipse(ctx, 96, 92, 50, 40)
    fill(ctx, rgba(breed.ear))
  }
  if (breed.stripe !== null) {
    const segs: [Point, Point][] = []
    for (let x = 82; x <= 160; x += 16) segs.push([{ x, y: 80 }, { x: x - 4, y: 108 }])
    line(ctx, segs)
    stroke(ctx, rgba(breed.stripe, 0.75), 4)
  }
  ctx.restore()
  body()
  stroke(ctx, outline, OUTLINE_W)

  leg({ x: 94, y: 180 }, { x: 92, y: ground }, false)
  leg({ x: 164, y: 180 }, { x: 170, y: ground }, false)

  // 头(四分之三侧脸,朝右)
  const flat = sp.angry ? 1 : 0
  ctx.beginPath()
  ctx.moveTo(178, 112)
  ctx.lineTo(180 - 10 * flat, 82 + 10 * flat)
  ctx.lineTo(194, 104)
  ctx.closePath()
  fill(ctx, rgba(darken(breed.ear, 0.1)))
  stroke(ctx, outline, OUTLINE_W)
  const head = () => ellipse(ctx, 170, 102, 58, 52)
  const hg = ctx.createRadialGradient(194, 118, 4, 196, 124, 34)
  hg.addColorStop(0, rgba(lighten(breed.body, 0.05)))
  hg.addColorStop(1, rgba(mix(breed.body, breed.bodyShade, 0.4)))
  head()
  fill(ctx, hg)
  ctx.save()
  head()
  ctx.clip()
  if (breed.mask !== null) {
    const m = ctx.createRadialGradient(214, 134, 2, 210, 128, 30)
    m.addColorStop(0, rgba(breed.mask, 0.98))
    m.addColorStop(0.5, rgba(breed.mask, 0.8))
    m.addColorStop(1, rgba(breed.mask, 0))
    ctx.fillStyle = m
    ctx.fillRect(170, 96, 60, 60)
  }
  if (breed.muzzle !== null) {
    ellipse(ctx, 196, 124, 34, 30)
    fill(ctx, rgba(breed.muzzle))
  }
  if (breed.cowPatch) {
    ellipse(ctx, 164, 96, 30, 30)
    fill(ctx, rgba(breed.ear))
  }
  ctx.restore()
  head()
  stroke(ctx, outline, OUTLINE_W)
  // 近处的耳朵
  ctx.beginPath()
  ctx.moveTo(198, 106)
  ctx.lineTo(210 - 16 * flat, 76 + 14 * flat)
  ctx.lineTo(220, 110)
  ctx.closePath()
  fill(ctx, rgba(breed.ear))
  stroke(ctx, outline, OUTLINE_W)
  polygon(ctx, [{ x: 203, y: 106 }, { x: 210 - 15 * flat, y: 84 + 13 * flat }, { x: 216, y: 108 }])
  fill(ctx, rgba(lighten(breed.earInner, 0.15), 0.8))

  // 眼睛:生气时上眼皮压下来,瞳孔缩成细缝,瞪着前方
  for (const [ex, er] of [[190, 7.5], [210, 8.5]] as [number, number][]) {
    const ey = 124
    ctx.save()
    if (sp.angry) {
      ctx.beginPath()
      ctx.moveTo(ex - 12, ey - 6)
      ctx.lineTo(ex + 12, ey + 1)
      ctx.lineTo(ex + 12, ey + 14)
      ctx.lineTo(ex - 12, ey + 14)
      ctx.closePath()
      ctx.clip()
    }
    ellipse(ctx, ex - er, ey - er, er * 2, er * 2)
    fill(ctx, rgba(breed.eye))
    stroke(ctx, rgba(darken(breed.eye, 0.6)), 1.2)
    const pw = sp.angry ? 2.6 : 7
    ellipse(ctx, ex + 2 - pw / 2, ey - er + 2, pw, er * 2 - 4)
    fill(ctx, '#141110')
    ctx.restore()
    if (sp.angry) {
      line(ctx, [[{ x: ex - 11, y: ey - 7 }, { x: ex + 10, y: ey }]])
      stroke(ctx, isDark(breed) ? 'rgba(255,255,255,0.5)' : rgba(breed.line), 2.2)
    }
  }

  // 鼻子、嘴
  polygon(ctx, [{ x: 222, y: 132 }, { x: 228, y: 131 }, { x: 226, y: 136 }])
  fill(ctx, rgba(breed.nose))
  if (sp.angry) {
    ctx.beginPath()
    ctx.moveTo(214, 140)
    ctx.quadraticCurveTo(222, 136, 228, 141)
    ctx.quadraticCurveTo(221, 152, 214, 140)
    fill(ctx, rgba(0x8e2f3a))
    stroke(ctx, isDark(breed) ? 'rgba(255,255,255,0.4)' : rgba(breed.line), 1.1)
    polygon(ctx, [{ x: 218, y: 140 }, { x: 221, y: 140 }, { x: 219.5, y: 144 }])
    fill(ctx, '#fff')
  } else {
    ctx.beginPath()
    ctx.moveTo(225, 136)
    ctx.quadraticCurveTo(222, 141, 217, 139)
    stroke(ctx, rgba(breed.line), 1.1)
  }
  ctx.beginPath()
  for (const [y0, y1] of [[134, 126], [137, 136], [140, 146]]) {
    ctx.moveTo(214, y0)
    ctx.quadraticCurveTo(232, y0 - 1, 250, y1)
  }
  stroke(ctx, rgba(breed.whisker[0], Math.min(1, breed.whisker[1] + 0.15)), 0.8)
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
        ctx.moveTo(110, 62)
        ctx.bezierCurveTo(112, 22, 188, 22, 190, 62)
        ctx.closePath()
      }
      dome()
      fill(ctx, rgba(0xe0574f))
      ctx.save()
      dome()
      ctx.clip()
      const ribs: [Point, Point][] = []
      for (let x = 116; x <= 184; x += 9) ribs.push([{ x, y: 24 }, { x, y: 62 }])
      line(ctx, ribs)
      stroke(ctx, rgba(0xc9433c), 1.6)
      ctx.restore()
      roundRect(ctx, { x: 106, y: 55, w: 88, h: 13 }, 6.5)
      fill(ctx, rgba(0xf4ede4))
      stroke(ctx, 'rgba(0,0,0,0.15)', 1)
      ellipse(ctx, 142, 16, 16, 16)
      fill(ctx, rgba(0xf4ede4))
      return
    }
    case Hat.Crown: {
      polygon(ctx, [
        { x: 134, y: 50 }, { x: 132, y: 30 }, { x: 142, y: 40 }, { x: 150, y: 24 },
        { x: 158, y: 40 }, { x: 168, y: 30 }, { x: 166, y: 50 },
      ])
      fill(ctx, rgba(0xf4c430))
      stroke(ctx, rgba(0xc99a12), 1.2)
      for (const [x, c] of [[141, 0xe0574f], [150, 0x45b4f5], [159, 0x7cc47f]]) {
        ellipse(ctx, x - 2.5, 42, 5, 5)
        fill(ctx, rgba(c))
      }
      return
    }
    case Hat.Bow: {
      const c = { x: 176, y: 48 }
      for (const side of [-1, 1]) {
        polygon(ctx, [c, { x: c.x + 14 * side, y: c.y - 9 }, { x: c.x + 14 * side, y: c.y + 9 }])
        fill(ctx, rgba(0xf27ba0))
        stroke(ctx, rgba(0xd45c83), 1.2)
      }
      ellipse(ctx, c.x - 4, c.y - 4, 8, 8)
      fill(ctx, rgba(0xd45c83))
      return
    }
    case Hat.Headphones: {
      ctx.beginPath()
      ctx.moveTo(106, 84)
      ctx.bezierCurveTo(102, 26, 198, 26, 194, 84)
      stroke(ctx, rgba(0x3b3b40), 6)
      for (const x of [96, 190]) {
        roundRect(ctx, { x, y: 70, w: 14, h: 28 }, 6)
        fill(ctx, rgba(0xf2a541))
        stroke(ctx, rgba(0x3b3b40), 2)
      }
      return
    }
    case Hat.Sunglasses: {
      for (const x of [Geo.eyeLeft.x, Geo.eyeRight.x]) {
        const lens = { x: x - 15, y: Geo.eyeLeft.y - 11, w: 30, h: 22 }
        roundRect(ctx, lens, 7)
        fill(ctx, rgba(0x1c1c1e, 0.95))
        roundRect(ctx, { x: lens.x + 5, y: lens.y + 4, w: 8, h: 3.5 }, 1.7)
        fill(ctx, 'rgba(255,255,255,0.35)')
      }
      ctx.beginPath()
      ctx.moveTo(144, 77)
      ctx.quadraticCurveTo(150, 73, 156, 77)
      stroke(ctx, rgba(0x1c1c1e), 2.4)
      return
    }
  }
}

// ---------- 键鼠 ----------

function drawKeyboard(ctx: Ctx, model: CatModel, now: number) {
  const kb = Geo.keyboard
  const shell = ctx.createLinearGradient(0, kb.y, 0, kb.y + kb.h)
  shell.addColorStop(0, rgba(0x45454c))
  shell.addColorStop(1, rgba(0x26262a))
  roundRect(ctx, kb, 10)
  fill(ctx, shell)
  roundRect(ctx, { x: kb.x + 0.5, y: kb.y + 0.5, w: kb.w - 1, h: kb.h - 1 }, 10)
  stroke(ctx, 'rgba(255,255,255,0.12)', 1)
  roundRect(ctx, { x: kb.x + 4, y: kb.y + 4, w: kb.w - 8, h: kb.h - 8 }, 7)
  fill(ctx, rgba(0x1d1d21))
  const pressed = !model.privacy && now < model.pressedKeyUntil ? model.pressedKey : null
  const legends = model.showLegends && !model.privacy
  const mac = model.platform === 'macos'
  for (const cell of KEY_CELLS) {
    const down = pressed === cell.rect
    const base = down ? 0xffd45c : cell.accent ? 0xf2a541 : 0xf4efe7
    const r = cell.rect
    // 键帽:底下一道深色的边,按下去时整颗往下沉、边看不见
    if (!down) {
      roundRect(ctx, { ...r, y: r.y + 1.2 }, 2.2)
      fill(ctx, rgba(darken(base, 0.22)))
    }
    const top = { ...r, y: r.y + (down ? 1.2 : 0), h: r.h - (down ? 0 : 0.6) }
    const face = ctx.createLinearGradient(0, top.y, 0, top.y + top.h)
    face.addColorStop(0, rgba(lighten(base, 0.35)))
    face.addColorStop(1, rgba(base))
    roundRect(ctx, top, 2.2)
    fill(ctx, face)
    if (legends && cell.legend) {
      const s = mac ? cell.legend.mac : cell.legend.win
      text(ctx, s, top.x + top.w / 2, top.y + top.h / 2 + 0.3, s.length > 2 ? 4.2 : 5.5, rgba(darken(base, 0.55)))
    }
  }
}

function drawMouse(ctx: Ctx, model: CatModel, now: number) {
  const c = { x: Geo.mouse.x + model.mouseOffset.x, y: Geo.mouse.y + model.mouseOffset.y }
  const r = { x: c.x - 13, y: c.y - 18, w: 26, h: 36 }
  ellipse(ctx, r.x + 1, r.y + 3, r.w, r.h)
  fill(ctx, 'rgba(60,40,20,0.14)')
  const shell = ctx.createLinearGradient(r.x, r.y, r.x + r.w, r.y + r.h)
  shell.addColorStop(0, rgba(0xffffff))
  shell.addColorStop(1, rgba(0xe6e0d6))
  ellipse(ctx, r.x, r.y, r.w, r.h)
  fill(ctx, shell)
  if (now < model.mouseClickUntil) {
    ctx.save()
    ellipse(ctx, r.x, r.y, r.w, r.h)
    ctx.clip()
    ctx.fillStyle = rgba(0xd9d1c4)
    ctx.fillRect(r.x, r.y, r.w / 2, r.h / 2 - 2)
    ctx.restore()
  }
  ellipse(ctx, r.x, r.y, r.w, r.h)
  stroke(ctx, rgba(0x9c958b), 1.3)
  line(ctx, [[{ x: c.x, y: r.y + 1 }, { x: c.x, y: c.y - 3 }], [{ x: r.x + 2, y: c.y - 3 }, { x: r.x + r.w - 2, y: c.y - 3 }]])
  stroke(ctx, rgba(0xb8b0a4), 1)
  roundRect(ctx, { x: c.x - 2.2, y: r.y + 5, w: 4.4, h: 8 }, 2.2)
  fill(ctx, rgba(0xf2a541))
}

// ---------- 特效与文字 ----------

function drawStandoffMarks(ctx: Ctx, model: CatModel, now: number) {
  const s = model.shift
  if (!s) return
  const t = now - s.start
  if (t < SHIFT.enterEnd || t >= SHIFT.standoffEnd) return
  const sec = t / 1000
  const pulse = 1 + 0.18 * Math.sin(sec * 14)
  ctx.save()
  ctx.translate(150, 96)
  ctx.scale(pulse, pulse)
  text(ctx, '💢', 0, 0, 22, '#e0574f', 400)
  ctx.restore()
  ctx.save()
  ctx.globalAlpha = 0.5 + 0.5 * Math.abs(Math.sin(sec * 9))
  line(ctx, [
    [{ x: 136, y: 120 }, { x: 128, y: 112 }],
    [{ x: 164, y: 120 }, { x: 172, y: 112 }],
    [{ x: 150, y: 116 }, { x: 150, y: 108 }],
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
    const size = wide ? 28 : 20
    const r = { x: c.x - size / 2, y: c.y - 10, w: size, h: 20 }
    ctx.save()
    ctx.globalAlpha = 1 - p * p
    roundRect(ctx, { ...r, y: r.y + 2 }, 4)
    fill(ctx, rgba(0xbdb5a8))
    roundRect(ctx, r, 4)
    fill(ctx, '#fff')
    stroke(ctx, rgba(0xbdb5a8), 1)
    text(ctx, cap.text, c.x, c.y + 0.5, wide ? 9 : 11, rgba(0x333333), 700)
    ctx.restore()
  }
}

function drawSnooze(ctx: Ctx, model: CatModel) {
  if (!model.paused || model.shift) return
  ;[10, 13, 16].forEach((size, i) => text(ctx, 'z', 192 + i * 11, 44 - i * 12, size, rgba(0x8a9bb0), 700))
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
