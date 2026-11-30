import { breedAt, Hat, rgba, type Breed } from './breeds'
import { Geo, KEY_CELLS, STAGE, type Point, type Rect } from './geo'
import { BLINK_MS, CatModel, KEYCAP_MS, SHIFT } from './model'

type Ctx = CanvasRenderingContext2D

const FONT = `-apple-system, "PingFang SC", "Segoe UI", "Microsoft YaHei", sans-serif`

/** 一只猫这一帧的姿态 */
interface Pose {
  dx: number
  dy: number
  /** 绕屁股歪身子的角度(弧度,正 = 顺时针) */
  tilt: number
  /** 炸毛程度 0...1:身子鼓、尾巴粗 */
  puff: number
  /** 整体缩放(换班时两只猫要同框,各缩一点) */
  scale: number
  /** 左右镜像(进场的猫面朝右,尾巴甩到左边,不戳到对面那只脸上) */
  mirror: boolean
  angry: boolean
  eyesClosed: boolean
  look: Point
  leftPaw: Point
  rightPaw: Point
  rightShoulder: Point
}

const pose = (over: Partial<Pose> = {}): Pose => ({
  dx: 0, dy: 0, tilt: 0, puff: 0, scale: 1, mirror: false, angry: false, eyesClosed: false,
  look: { x: 0, y: 0 }, leftPaw: Geo.leftRest, rightPaw: Geo.rightRest, rightShoulder: Geo.rightShoulder,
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

// ---------- 场景 ----------

/** 画整个场景:猫(换班时两只)、键盘、鼠标、飘起来的键帽、对话气泡 */
export function drawScene(ctx: Ctx, model: CatModel, now: number) {
  ctx.clearRect(0, 0, STAGE.w, STAGE.h)
  drawShadow(ctx)
  const cats = poses(model, now)
  for (const [breed, p] of cats) withPose(ctx, p, () => drawCat(ctx, breed, model.hat, p, now))
  drawKeyboard(ctx, model, now)
  drawMouse(ctx, model, now)
  for (const [breed, p] of cats) withPose(ctx, p, () => drawArms(ctx, breed, p))
  drawStandoffMarks(ctx, model, now)
  drawCounter(ctx, model)
  drawKeycaps(ctx, model, now)
  drawSnooze(ctx, model)
  drawBubble(ctx, model, now)
}

/** 只画一只猫的头和上半身(设置页的品种头像用) */
export function drawPortrait(ctx: Ctx, breed: Breed, hat: Hat, width: number, height: number) {
  const crop = { x: 60, y: 10, w: 180, h: 170 }
  const s = Math.min(width / crop.w, height / crop.h)
  ctx.save()
  ctx.clearRect(0, 0, width, height)
  ctx.translate((width - crop.w * s) / 2, (height - crop.h * s) / 2)
  ctx.scale(s, s)
  ctx.translate(-crop.x, -crop.y)
  const p = pose()
  drawCat(ctx, breed, hat, p, 0)
  drawArms(ctx, breed, p)
  ctx.restore()
}

function withPose(ctx: Ctx, p: Pose, draw: () => void) {
  ctx.save()
  ctx.translate(p.dx, p.dy)
  ctx.translate(Geo.pivot.x, Geo.pivot.y)
  ctx.rotate(p.tilt)
  const s = p.scale * (1 + 0.05 * p.puff)
  ctx.scale(p.mirror ? -s : s, s)
  ctx.translate(-Geo.pivot.x, -Geo.pivot.y)
  draw()
  ctx.restore()
}

function poses(model: CatModel, now: number): [Breed, Pose][] {
  const s = model.shift
  if (!s) return [[model.breed, workingPose(model, now)]]
  const t = now - s.start
  const old = pose({ look: { x: -1, y: 0.1 } })
  // 镜像后本地坐标的 -x 就是屏幕上的右边:看向对面那只
  const neu = pose({ look: { x: -1, y: 0.1 }, mirror: true })
  const offstage = STAGE.w + 60
  const gap = 70
  const lean = 0.2
  const small = 0.88
  const hop = -Math.abs(Math.sin((t / 1000) * Math.PI * 5)) * 7

  if (t < SHIFT.enterEnd) {
    const e = easeOut(t / SHIFT.enterEnd)
    neu.dx = -offstage + (offstage - gap) * e
    neu.dy = hop
    neu.scale = small
    old.dx = gap * e
    old.scale = 1 - (1 - small) * e
  } else if (t < SHIFT.standoffEnd) {
    const k = clamp01((t - SHIFT.enterEnd) / 250)
    const shake = Math.sin((t / 1000) * 46) * 1.3 * k
    Object.assign(old, { dx: gap + shake, tilt: -lean * k, puff: k, scale: small, angry: true })
    Object.assign(neu, { dx: -gap - shake, tilt: lean * k, puff: k, scale: small, angry: true })
  } else if (t < SHIFT.exitEnd) {
    const e = easeIn((t - SHIFT.standoffEnd) / (SHIFT.exitEnd - SHIFT.standoffEnd))
    const relax = 1 - clamp01((t - SHIFT.standoffEnd) / 300)
    Object.assign(old, { dx: gap + (offstage - gap) * e, dy: hop, tilt: -lean * relax, puff: relax, scale: small })
    Object.assign(neu, { dx: -gap, tilt: lean * relax, puff: relax, scale: small })
  } else {
    const e = easeOut(clamp01((t - SHIFT.exitEnd) / (SHIFT.total - SHIFT.exitEnd)))
    Object.assign(neu, { dx: -gap * (1 - e), scale: small + (1 - small) * e, mirror: false, look: { x: 0, y: 0 } })
    return [[breedAt(s.to), neu]]
  }
  return [
    [breedAt(s.from), old],
    [breedAt(s.to), neu],
  ]
}

function workingPose(model: CatModel, now: number): Pose {
  const p = pose({ look: model.look })
  p.eyesClosed = model.paused || (now >= model.blinkAt && now - model.blinkAt < BLINK_MS)
  if (now < model.leftPressUntil) p.leftPaw = model.leftPress
  if (now < model.mouseActiveUntil) {
    const click = now < model.mouseClickUntil ? 2 : 0
    p.rightPaw = { x: Geo.mouse.x + model.mouseOffset.x - 3, y: Geo.mouse.y + model.mouseOffset.y - 9 + click }
    p.rightShoulder = Geo.rightShoulderOnMouse
  } else if (now < model.rightPressUntil) {
    p.rightPaw = model.rightPress
  }
  return p
}

// ---------- 配色工具 ----------

function mix(a: number, b: number, t: number): number {
  const ch = (h: number, s: number) => (h >> s) & 0xff
  const m = (s: number) => Math.round(ch(a, s) + (ch(b, s) - ch(a, s)) * t)
  return (m(16) << 16) | (m(8) << 8) | m(0)
}
const lighten = (h: number, t: number) => mix(h, 0xffffff, t)
const darken = (h: number, t: number) => mix(h, 0x000000, t)
/** 描边色:比身上的暗部再深一截,半透明,像手绘贴纸的轮廓 */
const outlineOf = (b: Breed) => rgba(darken(b.bodyShade, 0.45), 0.7)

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

const HEAD_START = { x: 0, y: 42 }
const HEAD: Seg[] = [
  { c1: { x: 34, y: 42 }, c2: { x: 54, y: 52 }, p: { x: 60, y: 70 } },
  { c1: { x: 66, y: 86 }, c2: { x: 71, y: 100 }, p: { x: 72, y: 114 } },
  // 腮帮上的一撮毛
  { p: { x: 65, y: 122 } },
  { p: { x: 71, y: 127 } },
  { c1: { x: 66, y: 140 }, c2: { x: 56, y: 149 }, p: { x: 42, y: 152 } },
  { c1: { x: 28, y: 156 }, c2: { x: 14, y: 157 }, p: { x: 0, y: 157 } },
]
const BODY_START = { x: 0, y: 128 }
const BODY: Seg[] = [
  { c1: { x: 38, y: 128 }, c2: { x: 60, y: 146 }, p: { x: 66, y: 174 } },
  { c1: { x: 72, y: 204 }, c2: { x: 68, y: 240 }, p: { x: 50, y: 254 } },
  { p: { x: 0, y: 254 } },
]

const headPath = (ctx: Ctx) => symmetric(ctx, 150, HEAD_START, HEAD)
const bodyPath = (ctx: Ctx) => symmetric(ctx, 150, BODY_START, BODY)

// ---------- 猫 ----------

function drawCat(ctx: Ctx, breed: Breed, hat: Hat, p: Pose, now: number) {
  drawTail(ctx, breed, p.puff, now)
  drawBody(ctx, breed)
  drawEars(ctx, breed, p.angry)
  drawHead(ctx, breed, p)
  drawHat(ctx, hat)
}

/** 地上的影子:垫在猫和键盘底下 */
function drawShadow(ctx: Ctx) {
  ctx.save()
  ctx.translate(142, 262)
  ctx.scale(1, 0.09)
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 140)
  g.addColorStop(0, 'rgba(60,40,20,0.22)')
  g.addColorStop(1, 'rgba(60,40,20,0)')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(0, 0, 140, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function drawTail(ctx: Ctx, breed: Breed, puff: number, now: number) {
  const sway = Math.sin((now / 1000) * 2.2) * 6 * (1 - puff)
  const path = () => {
    ctx.beginPath()
    ctx.moveTo(196, 214)
    ctx.bezierCurveTo(246, 222, 268, 196, 258 + sway * 0.4, 168 - puff * 8)
    ctx.bezierCurveTo(252 + sway * 0.6, 150 - puff * 10, 240 + sway, 140 - puff * 12, 230 + sway, 132 - puff * 14)
  }
  const width = 15 + 9 * puff
  if (puff > 0) {
    // 炸毛:外面一圈短刺
    path()
    ctx.setLineDash([2, 2.5])
    stroke(ctx, rgba(breed.tail, 0.85), width + 8)
    ctx.setLineDash([])
  }
  path()
  stroke(ctx, outlineOf(breed), width + 3)
  path()
  stroke(ctx, rgba(breed.tail), width)
  if (breed.tailRing !== null) {
    path()
    ctx.setLineDash([5, 8])
    ctx.lineDashOffset = -3
    stroke(ctx, rgba(breed.tailRing), width, 'butt')
    ctx.setLineDash([])
    ctx.lineDashOffset = 0
  }
  // 尾巴尖上的一点高光
  path()
  ctx.save()
  ctx.translate(-1.5, -1.5)
  stroke(ctx, rgba(0xffffff, 0.12), width * 0.35)
  ctx.restore()
}

function drawBody(ctx: Ctx, breed: Breed) {
  const g = ctx.createRadialGradient(132, 150, 10, 150, 190, 120)
  g.addColorStop(0, rgba(lighten(breed.body, 0.08)))
  g.addColorStop(0.55, rgba(breed.body))
  g.addColorStop(1, rgba(breed.bodyShade))
  bodyPath(ctx)
  fill(ctx, g)

  ctx.save()
  bodyPath(ctx)
  ctx.clip()
  // 胸口一片浅色,边缘柔和
  const belly = ctx.createRadialGradient(150, 196, 4, 150, 196, 50)
  belly.addColorStop(0, rgba(breed.belly, breed.muzzle === null ? 0.9 : 1))
  belly.addColorStop(0.75, rgba(breed.belly, breed.muzzle === null ? 0.55 : 0.9))
  belly.addColorStop(1, rgba(breed.belly, 0))
  ctx.fillStyle = belly
  ctx.fillRect(90, 140, 120, 130)
  if (breed.cowPatch) {
    ellipse(ctx, 78, 160, 44, 40)
    fill(ctx, rgba(breed.ear))
    ellipse(ctx, 190, 184, 36, 30)
    fill(ctx, rgba(breed.ear))
  }
  if (breed.stripe !== null) {
    const segs: [Point, Point][] = []
    for (let y = 160; y <= 210; y += 15) {
      segs.push([{ x: 82, y }, { x: 98, y: y + 5 }], [{ x: 218, y }, { x: 202, y: y + 5 }])
    }
    line(ctx, segs)
    stroke(ctx, rgba(breed.stripe, 0.75), 4.5)
  }
  ctx.restore()

  bodyPath(ctx)
  stroke(ctx, outlineOf(breed), 1.8)
}

function earPath(ctx: Ctx, sign: number, inner: boolean, flat: number) {
  const x = (dx: number) => 150 + dx * sign
  // 生气时耳尖往外、往下压
  const tx = flat * 1.4
  const ty = flat
  ctx.beginPath()
  if (inner) {
    ctx.moveTo(x(55), 80)
    ctx.bezierCurveTo(x(58), 62, x(54 + tx), 44 + ty, x(48 + tx), 36 + ty)
    ctx.quadraticCurveTo(x(45 + tx), 32 + ty, x(41 + tx), 37 + ty)
    ctx.bezierCurveTo(x(35), 44, x(28), 50, x(22), 58)
  } else {
    ctx.moveTo(x(62), 88)
    ctx.bezierCurveTo(x(66), 64, x(60 + tx), 38 + ty, x(52 + tx), 25 + ty)
    ctx.quadraticCurveTo(x(47 + tx), 18 + ty, x(41 + tx), 24 + ty)
    ctx.bezierCurveTo(x(32), 33, x(20), 44, x(10), 54)
  }
  ctx.closePath()
}

function drawEars(ctx: Ctx, breed: Breed, angry: boolean) {
  const flat = angry ? 9 : 0
  for (const sign of [-1, 1]) {
    earPath(ctx, sign, false, flat)
    fill(ctx, rgba(breed.ear))
    stroke(ctx, outlineOf(breed), 1.8)
    const g = ctx.createLinearGradient(0, 30, 0, 80)
    g.addColorStop(0, rgba(breed.earInner, 0.6))
    g.addColorStop(1, rgba(lighten(breed.earInner, 0.25)))
    earPath(ctx, sign, true, flat)
    fill(ctx, g)
  }
}

function drawHead(ctx: Ctx, breed: Breed, p: Pose) {
  const g = ctx.createRadialGradient(138, 78, 8, 150, 104, 92)
  g.addColorStop(0, rgba(lighten(breed.body, 0.1)))
  g.addColorStop(0.6, rgba(breed.body))
  g.addColorStop(1, rgba(mix(breed.body, breed.bodyShade, 0.7)))
  headPath(ctx)
  fill(ctx, g)

  ctx.save()
  headPath(ctx)
  ctx.clip()
  if (breed.mask !== null) {
    // 暹罗面罩:从鼻子往外晕开,盖住两只眼睛
    const m = ctx.createRadialGradient(150, 116, 4, 150, 110, 58)
    m.addColorStop(0, rgba(breed.mask, 0.97))
    m.addColorStop(0.4, rgba(breed.mask, 0.85))
    m.addColorStop(0.75, rgba(breed.mask, 0.35))
    m.addColorStop(1, rgba(breed.mask, 0))
    ctx.fillStyle = m
    ctx.fillRect(70, 40, 160, 130)
  }
  if (breed.muzzle !== null) {
    ctx.beginPath()
    ctx.moveTo(150, 86)
    ctx.bezierCurveTo(136, 88, 128, 104, 120, 124)
    ctx.bezierCurveTo(112, 140, 104, 150, 96, 162)
    ctx.lineTo(204, 162)
    ctx.bezierCurveTo(196, 150, 188, 140, 180, 124)
    ctx.bezierCurveTo(172, 104, 164, 88, 150, 86)
    fill(ctx, rgba(breed.muzzle))
  }
  if (breed.cowPatch) {
    ellipse(ctx, 152, 30, 76, 66)
    fill(ctx, rgba(breed.ear))
  }
  if (breed.stripe !== null) {
    line(ctx, [
      [{ x: 141, y: 46 }, { x: 144, y: 60 }],
      [{ x: 150, y: 44 }, { x: 150, y: 61 }],
      [{ x: 159, y: 46 }, { x: 156, y: 60 }],
      [{ x: 80, y: 96 }, { x: 94, y: 100 }],
      [{ x: 82, y: 108 }, { x: 95, y: 110 }],
      [{ x: 220, y: 96 }, { x: 206, y: 100 }],
      [{ x: 218, y: 108 }, { x: 205, y: 110 }],
    ])
    stroke(ctx, rgba(breed.stripe), 4)
  }
  // 腮红
  for (const x of [110, 190]) {
    const b = ctx.createRadialGradient(x, 126, 0, x, 126, 12)
    b.addColorStop(0, rgba(0xff8fa3, breed.mask !== null || breed.body < 0x404040 ? 0.25 : 0.4))
    b.addColorStop(1, rgba(0xff8fa3, 0))
    ctx.fillStyle = b
    ctx.fillRect(x - 14, 112, 28, 28)
  }
  ctx.restore()

  headPath(ctx)
  stroke(ctx, outlineOf(breed), 1.8)

  drawEye(ctx, Geo.eyeLeft, p, breed, false)
  drawEye(ctx, Geo.eyeRight, p, breed, true)

  // 鼻子:圆润的小倒三角 + 一点高光
  const noseY = 118
  ctx.beginPath()
  ctx.moveTo(144.5, noseY - 2)
  ctx.quadraticCurveTo(150, noseY - 5, 155.5, noseY - 2)
  ctx.quadraticCurveTo(155, noseY + 2, 150, noseY + 4.5)
  ctx.quadraticCurveTo(145, noseY + 2, 144.5, noseY - 2)
  fill(ctx, rgba(breed.nose))
  ellipse(ctx, 147.5, noseY - 2.6, 3, 1.6)
  fill(ctx, 'rgba(255,255,255,0.45)')

  if (p.angry) {
    // 哈气:张嘴露出一点红和小尖牙
    ctx.beginPath()
    ctx.moveTo(143, 126)
    ctx.quadraticCurveTo(150, 121, 157, 126)
    ctx.quadraticCurveTo(150, 138, 143, 126)
    fill(ctx, rgba(0x8e2f3a))
    stroke(ctx, rgba(breed.line), 1.3)
    for (const x of [145.5, 154.5]) {
      polygon(ctx, [{ x: x - 1.5, y: 125 }, { x: x + 1.5, y: 125 }, { x, y: 128.5 }])
      fill(ctx, '#fff')
    }
  } else {
    // ω 形小嘴
    ctx.beginPath()
    ctx.moveTo(150, noseY + 4.5)
    ctx.lineTo(150, noseY + 7)
    ctx.moveTo(150, noseY + 7)
    ctx.bezierCurveTo(149, noseY + 11, 143, noseY + 11, 142.5, noseY + 7.5)
    ctx.moveTo(150, noseY + 7)
    ctx.bezierCurveTo(151, noseY + 11, 157, noseY + 11, 157.5, noseY + 7.5)
    stroke(ctx, rgba(breed.line), 1.4)
  }

  const whiskers: [Point, Point, Point][] = [
    [{ x: 122, y: 117 }, { x: 104, y: 111 }, { x: 88, y: 112 }],
    [{ x: 122, y: 122 }, { x: 104, y: 121 }, { x: 87, y: 124 }],
    [{ x: 123, y: 127 }, { x: 108, y: 130 }, { x: 93, y: 136 }],
  ]
  ctx.beginPath()
  for (const [a, c, b] of whiskers) {
    ctx.moveTo(a.x, a.y)
    ctx.quadraticCurveTo(c.x, c.y, b.x, b.y)
    ctx.moveTo(300 - a.x, a.y)
    ctx.quadraticCurveTo(300 - c.x, c.y, 300 - b.x, b.y)
  }
  stroke(ctx, rgba(breed.whisker[0], breed.whisker[1]), 0.9)
}

function drawEye(ctx: Ctx, c: Point, p: Pose, breed: Breed, mirror: boolean) {
  if (p.eyesClosed) {
    // 眯眼:向下弯的弧线 + 睫毛
    ctx.beginPath()
    ctx.moveTo(c.x - 11, c.y)
    ctx.quadraticCurveTo(c.x, c.y + 8, c.x + 11, c.y)
    stroke(ctx, rgba(breed.line), 2.4)
    return
  }
  const rx = 13
  const ry = 14
  if (p.angry) {
    // 怒目:上眼皮压下来,只露下半个眼睛
    ctx.save()
    ctx.beginPath()
    const sign = mirror ? -1 : 1
    ctx.moveTo(c.x - 16, c.y - 4 - 4 * sign)
    ctx.lineTo(c.x + 16, c.y - 4 + 4 * sign)
    ctx.lineTo(c.x + 16, c.y + 20)
    ctx.lineTo(c.x - 16, c.y + 20)
    ctx.closePath()
    ctx.clip()
  }
  const iris = ctx.createRadialGradient(c.x, c.y + 6, 1, c.x, c.y + 2, rx + 2)
  iris.addColorStop(0, rgba(lighten(breed.eye, 0.45)))
  iris.addColorStop(0.6, rgba(breed.eye))
  iris.addColorStop(1, rgba(darken(breed.eye, 0.3)))
  ellipse(ctx, c.x - rx, c.y - ry, rx * 2, ry * 2)
  fill(ctx, iris)
  const pupil = { x: c.x + p.look.x * 4.5, y: c.y + p.look.y * 4.5 }
  const pw = p.angry ? 4 : 12
  ellipse(ctx, pupil.x - pw / 2, pupil.y - 9.5, pw, 19)
  fill(ctx, '#15110f')
  // 两个高光,让眼睛有神
  ellipse(ctx, pupil.x - 6, pupil.y - 8, 6.5, 6.5)
  fill(ctx, '#fff')
  ellipse(ctx, pupil.x + 2.5, pupil.y + 4, 2.6, 2.6)
  fill(ctx, 'rgba(255,255,255,0.85)')
  ellipse(ctx, c.x - rx, c.y - ry, rx * 2, ry * 2)
  stroke(ctx, rgba(darken(breed.eye, 0.55), 0.9), 1.6)
  if (p.angry) {
    ctx.restore()
    const sign = mirror ? -1 : 1
    line(ctx, [[{ x: c.x - 15, y: c.y - 5 - 4 * sign }, { x: c.x + 15, y: c.y - 5 + 4 * sign }]])
    stroke(ctx, rgba(breed.line), 3)
  } else {
    // 上眼线
    ctx.beginPath()
    ctx.ellipse(c.x, c.y, rx + 0.3, ry + 0.3, 0, Math.PI * 1.08, Math.PI * 1.92)
    stroke(ctx, rgba(breed.line), 2.4)
  }
}

function drawArms(ctx: Ctx, breed: Breed, p: Pose) {
  const outline = outlineOf(breed)
  for (const [shoulder, paw] of [
    [Geo.leftShoulder, p.leftPaw],
    [p.rightShoulder, p.rightPaw],
  ] as [Point, Point][]) {
    // 圆滚滚的前腿:先描一圈轮廓再填色;暹罗这种重点色从肘部往下渐深
    const g = ctx.createLinearGradient(shoulder.x, shoulder.y, paw.x, paw.y)
    g.addColorStop(0, rgba(breed.body))
    g.addColorStop(0.35, rgba(breed.body))
    g.addColorStop(1, rgba(breed.paw))
    line(ctx, [[shoulder, paw]])
    stroke(ctx, outline, 23)
    line(ctx, [[shoulder, paw]])
    ctx.strokeStyle = g
    ctx.lineWidth = 20
    ctx.lineCap = 'round'
    ctx.stroke()
    // 肉垫爪子
    ellipse(ctx, paw.x - 13, paw.y - 8.5, 26, 19)
    fill(ctx, rgba(breed.paw))
    stroke(ctx, outline, 1.6)
    ctx.beginPath()
    for (const dx of [-4.5, 4.5]) {
      ctx.moveTo(paw.x + dx, paw.y + 9)
      ctx.quadraticCurveTo(paw.x + dx * 1.05, paw.y + 5, paw.x + dx * 0.9, paw.y + 3)
    }
    stroke(ctx, outline, 1.2)
  }
}

// ---------- 装扮 ----------

function drawHat(ctx: Ctx, hat: Hat) {
  switch (hat) {
    case Hat.None:
      return
    case Hat.Beanie: {
      const dome = () => {
        ctx.beginPath()
        ctx.moveTo(94, 74)
        ctx.bezierCurveTo(100, 18, 200, 18, 206, 74)
        ctx.closePath()
      }
      dome()
      fill(ctx, rgba(0xe0574f))
      ctx.save()
      dome()
      ctx.clip()
      const ribs: [Point, Point][] = []
      for (let x = 104; x <= 196; x += 12) ribs.push([{ x, y: 20 }, { x, y: 74 }])
      line(ctx, ribs)
      stroke(ctx, rgba(0xc9433c), 2)
      ctx.restore()
      roundRect(ctx, { x: 90, y: 66, w: 120, h: 16 }, 8)
      fill(ctx, rgba(0xf4ede4))
      ellipse(ctx, 140, 16, 20, 20)
      fill(ctx, rgba(0xf4ede4))
      return
    }
    case Hat.Crown: {
      polygon(ctx, [
        { x: 128, y: 56 }, { x: 126, y: 34 }, { x: 138, y: 44 }, { x: 150, y: 28 },
        { x: 162, y: 44 }, { x: 174, y: 34 }, { x: 172, y: 56 },
      ])
      fill(ctx, rgba(0xf4c430))
      stroke(ctx, rgba(0xc99a12), 1.2)
      for (const [x, c] of [[138, 0xe0574f], [150, 0x45b4f5], [162, 0x7cc47f]]) {
        ellipse(ctx, x - 3, 47, 6, 6)
        fill(ctx, rgba(c))
      }
      return
    }
    case Hat.Bow: {
      const c = { x: 186, y: 54 }
      for (const side of [-1, 1]) {
        polygon(ctx, [c, { x: c.x + 18 * side, y: c.y - 11 }, { x: c.x + 18 * side, y: c.y + 11 }])
        fill(ctx, rgba(0xf27ba0))
        stroke(ctx, rgba(0xd45c83), 1.2)
      }
      ellipse(ctx, c.x - 5, c.y - 5, 10, 10)
      fill(ctx, rgba(0xd45c83))
      return
    }
    case Hat.Headphones: {
      ctx.beginPath()
      ctx.moveTo(90, 100)
      ctx.bezierCurveTo(86, 20, 214, 20, 210, 100)
      stroke(ctx, rgba(0x3b3b40), 7)
      for (const x of [78, 206]) {
        roundRect(ctx, { x, y: 86, w: 16, h: 32 }, 7)
        fill(ctx, rgba(0xf2a541))
        stroke(ctx, rgba(0x3b3b40), 2)
      }
      return
    }
    case Hat.Sunglasses: {
      for (const x of [Geo.eyeLeft.x, Geo.eyeRight.x]) {
        const lens = { x: x - 18, y: Geo.eyeLeft.y - 13, w: 36, h: 27 }
        roundRect(ctx, lens, 8)
        fill(ctx, rgba(0x1c1c1e, 0.95))
        roundRect(ctx, { x: lens.x + 6, y: lens.y + 5, w: 10, h: 4 }, 2)
        fill(ctx, 'rgba(255,255,255,0.35)')
      }
      ctx.beginPath()
      ctx.moveTo(141, 99)
      ctx.quadraticCurveTo(150, 94, 159, 99)
      stroke(ctx, rgba(0x1c1c1e), 2.5)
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
  ctx.translate(150, 30)
  ctx.scale(pulse, pulse)
  text(ctx, '💢', 0, 0, 22, '#e0574f', 400)
  ctx.restore()
  ctx.save()
  ctx.globalAlpha = 0.5 + 0.5 * Math.abs(Math.sin(sec * 9))
  line(ctx, [
    [{ x: 132, y: 58 }, { x: 124, y: 50 }],
    [{ x: 168, y: 58 }, { x: 176, y: 50 }],
    [{ x: 150, y: 52 }, { x: 150, y: 44 }],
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
  ;[10, 13, 16].forEach((size, i) => text(ctx, 'z', 206 + i * 11, 52 - i * 13, size, rgba(0x8a9bb0), 700))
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
