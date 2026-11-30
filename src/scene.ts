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

const mirrored = (pts: Point[]) => pts.map((p) => ({ x: 300 - p.x, y: p.y }))
const easeIn = (x: number) => x * x
const easeOut = (x: number) => 1 - (1 - x) * (1 - x)
const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

// ---------- 场景 ----------

/** 画整个场景:猫(换班时两只)、键盘、鼠标、飘起来的键帽、对话气泡 */
export function drawScene(ctx: Ctx, model: CatModel, now: number) {
  ctx.clearRect(0, 0, STAGE.w, STAGE.h)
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

// ---------- 猫 ----------

function drawCat(ctx: Ctx, breed: Breed, hat: Hat, p: Pose, now: number) {
  drawTail(ctx, breed, p.puff, now)
  drawBody(ctx, breed)
  drawHead(ctx, breed, p)
  drawHat(ctx, hat)
}

function drawTail(ctx: Ctx, breed: Breed, puff: number, now: number) {
  const sway = Math.sin((now / 1000) * 2.2) * 7 * (1 - puff)
  const path = () => {
    ctx.beginPath()
    ctx.moveTo(196, 196)
    ctx.bezierCurveTo(262, 206, 270 + sway * 0.5, 150 - puff * 10, 252 + sway, 132 - puff * 14)
  }
  const width = 15 + 10 * puff
  if (puff > 0) {
    // 炸毛:外面一圈短刺
    path()
    ctx.setLineDash([2, 2.5])
    stroke(ctx, rgba(breed.tail, 0.8), width + 7)
    ctx.setLineDash([])
  }
  path()
  stroke(ctx, rgba(breed.tail), width)
  if (breed.tailRing !== null) {
    path()
    ctx.setLineDash([5, 9])
    ctx.lineDashOffset = -4
    stroke(ctx, rgba(breed.tailRing), width, 'butt')
    ctx.setLineDash([])
    ctx.lineDashOffset = 0
  }
}

function drawBody(ctx: Ctx, breed: Breed) {
  const r = { x: 70, y: 108, w: 160, h: 152 }
  const g = ctx.createLinearGradient(0, r.y + 40, 0, r.y + r.h)
  g.addColorStop(0, rgba(breed.body))
  g.addColorStop(1, rgba(breed.bodyShade))
  ellipse(ctx, r.x, r.y, r.w, r.h)
  fill(ctx, g)
  ellipse(ctx, 112, 140, 76, 90)
  fill(ctx, rgba(breed.belly, breed.muzzle === null ? 0.75 : 1))

  if (breed.cowPatch || breed.stripe !== null) {
    ctx.save()
    ellipse(ctx, r.x, r.y, r.w, r.h)
    ctx.clip()
    if (breed.cowPatch) {
      ellipse(ctx, 78, 150, 46, 38)
      fill(ctx, rgba(breed.ear))
      ellipse(ctx, 186, 176, 34, 28)
      fill(ctx, rgba(breed.ear))
    }
    if (breed.stripe !== null) {
      const segs: [Point, Point][] = []
      for (let y = 150; y <= 200; y += 16) {
        segs.push([{ x: 72, y }, { x: 92, y: y + 4 }], [{ x: 228, y }, { x: 208, y: y + 4 }])
      }
      line(ctx, segs)
      stroke(ctx, rgba(breed.stripe, 0.7), 4)
    }
    ctx.restore()
  }
}

function drawHead(ctx: Ctx, breed: Breed, p: Pose) {
  // 生气时耳朵往两边压
  const flat = p.angry ? 8 : 0
  const outer = [{ x: 94, y: 86 }, { x: 104 - flat * 1.5, y: 22 + flat }, { x: 144, y: 54 }]
  const inner = [{ x: 103, y: 74 }, { x: 109 - flat * 1.5, y: 36 + flat }, { x: 133, y: 57 }]
  for (const pts of [outer, mirrored(outer)]) {
    polygon(ctx, pts)
    fill(ctx, rgba(breed.ear))
  }
  for (const pts of [inner, mirrored(inner)]) {
    polygon(ctx, pts)
    fill(ctx, rgba(breed.earInner))
  }

  const head = () => ellipse(ctx, 86, 46, 128, 112)
  head()
  fill(ctx, rgba(breed.body))

  ctx.save()
  head()
  ctx.clip()
  if (breed.mask !== null) {
    const g = ctx.createRadialGradient(150, 110, 0, 150, 110, 52)
    g.addColorStop(0, rgba(breed.mask, 0.96))
    g.addColorStop(0.45, rgba(breed.mask, 0.78))
    g.addColorStop(1, rgba(breed.mask, 0))
    ctx.fillStyle = g
    ctx.fillRect(80, 40, 140, 130)
  }
  if (breed.muzzle !== null) {
    ctx.beginPath()
    ctx.moveTo(150, 84)
    ctx.quadraticCurveTo(112, 96, 100, 160)
    ctx.lineTo(200, 160)
    ctx.quadraticCurveTo(188, 96, 150, 84)
    fill(ctx, rgba(breed.muzzle))
  }
  if (breed.cowPatch) {
    ellipse(ctx, 150, 40, 62, 58)
    fill(ctx, rgba(breed.ear))
  }
  if (breed.stripe !== null) {
    line(ctx, [
      [{ x: 140, y: 50 }, { x: 143, y: 64 }],
      [{ x: 150, y: 48 }, { x: 150, y: 64 }],
      [{ x: 160, y: 50 }, { x: 157, y: 64 }],
    ])
    stroke(ctx, rgba(breed.stripe), 4)
  }
  if (breed.mask === null && !breed.cowPatch) {
    for (const x of [108, 176]) {
      ellipse(ctx, x, 114, 16, 9)
      fill(ctx, rgba(0xf29ca3, 0.35))
    }
  }
  ctx.restore()

  drawEye(ctx, Geo.eyeLeft, p, breed, false)
  drawEye(ctx, Geo.eyeRight, p, breed, true)

  polygon(ctx, [{ x: 145, y: 116 }, { x: 155, y: 116 }, { x: 150, y: 122 }])
  fill(ctx, rgba(breed.nose))

  if (p.angry) {
    // 哈气:张嘴露出一点红
    ellipse(ctx, 143, 123, 14, 10)
    fill(ctx, rgba(0x8e2f3a))
    stroke(ctx, rgba(breed.line), 1.2)
  } else {
    ctx.beginPath()
    ctx.moveTo(150, 122)
    ctx.quadraticCurveTo(149, 128, 143, 127)
    ctx.moveTo(150, 122)
    ctx.quadraticCurveTo(151, 128, 157, 127)
    stroke(ctx, rgba(breed.line), 1.3)
  }

  const whiskers: [Point, Point][] = []
  for (const [a, b] of [
    [{ x: 128, y: 118 }, { x: 92, y: 111 }],
    [{ x: 128, y: 122 }, { x: 90, y: 124 }],
  ] as [Point, Point][]) {
    whiskers.push([a, b], [{ x: 300 - a.x, y: a.y }, { x: 300 - b.x, y: b.y }])
  }
  line(ctx, whiskers)
  stroke(ctx, rgba(breed.whisker[0], breed.whisker[1]), 1)
}

function drawEye(ctx: Ctx, c: Point, p: Pose, breed: Breed, mirror: boolean) {
  if (p.eyesClosed) {
    ctx.beginPath()
    ctx.moveTo(c.x - 11, c.y + 1)
    ctx.quadraticCurveTo(c.x, c.y + 7, c.x + 11, c.y + 1)
    stroke(ctx, rgba(breed.line), 2.4)
    return
  }
  ellipse(ctx, c.x - 12, c.y - 13, 24, 26)
  fill(ctx, rgba(breed.eye))
  stroke(ctx, rgba(breed.line, 0.8), 1.4)
  const pupil = { x: c.x + p.look.x * 5, y: c.y + p.look.y * 5 }
  const w = p.angry ? 3.5 : 9
  ellipse(ctx, pupil.x - w / 2, pupil.y - 9, w, 18)
  fill(ctx, '#111')
  ellipse(ctx, pupil.x - 4.5, pupil.y - 7, 4.4, 4.4)
  fill(ctx, '#fff')
  if (p.angry) {
    // 皱眉:眉毛朝鼻子压下去
    const sign = mirror ? -1 : 1
    line(ctx, [[{ x: c.x - 13 * sign, y: c.y - 19 }, { x: c.x + 9 * sign, y: c.y - 12 }]])
    stroke(ctx, rgba(breed.line), 3)
  }
}

function drawArms(ctx: Ctx, breed: Breed, p: Pose) {
  for (const [shoulder, paw] of [
    [Geo.leftShoulder, p.leftPaw],
    [p.rightShoulder, p.rightPaw],
  ] as [Point, Point][]) {
    const g = ctx.createLinearGradient(shoulder.x, shoulder.y, paw.x, paw.y)
    g.addColorStop(0, rgba(breed.body))
    g.addColorStop(1, rgba(breed.paw))
    line(ctx, [[shoulder, paw]])
    ctx.strokeStyle = g
    ctx.lineWidth = 20
    ctx.lineCap = 'round'
    ctx.stroke()
    ellipse(ctx, paw.x - 12, paw.y - 8, 24, 17)
    fill(ctx, rgba(breed.paw))
    line(ctx, [-4, 4].map((dx) => [{ x: paw.x + dx, y: paw.y + 4 }, { x: paw.x + dx, y: paw.y + 7.5 }] as [Point, Point]))
    stroke(ctx, rgba(breed.line, 0.35), 1)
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
        const lens = { x: x - 16, y: Geo.eyeLeft.y - 11, w: 32, h: 22 }
        roundRect(ctx, lens, 8)
        fill(ctx, rgba(0x1c1c1e, 0.95))
        roundRect(ctx, { x: lens.x + 5, y: lens.y + 4, w: 9, h: 4 }, 2)
        fill(ctx, 'rgba(255,255,255,0.35)')
      }
      ctx.beginPath()
      ctx.moveTo(144, 96)
      ctx.quadraticCurveTo(150, 92, 156, 96)
      stroke(ctx, rgba(0x1c1c1e), 2.5)
      return
    }
  }
}

// ---------- 键鼠 ----------

function drawKeyboard(ctx: Ctx, model: CatModel, now: number) {
  const kb = Geo.keyboard
  roundRect(ctx, { ...kb, y: kb.y + 3 }, 9)
  fill(ctx, 'rgba(0,0,0,0.12)')
  roundRect(ctx, kb, 9)
  fill(ctx, rgba(0x2b2b2f))
  roundRect(ctx, { x: kb.x + 3, y: kb.y + 3, w: kb.w - 6, h: kb.h - 6 }, 7)
  fill(ctx, rgba(0x3a3a40))
  const pressed = !model.privacy && now < model.pressedKeyUntil ? model.pressedKey : null
  const legends = model.showLegends && !model.privacy
  const mac = model.platform === 'macos'
  for (const cell of KEY_CELLS) {
    const down = pressed === cell.rect
    const r = down ? { ...cell.rect, y: cell.rect.y + 1 } : cell.rect
    roundRect(ctx, r, 2)
    fill(ctx, down ? rgba(0xffd45c) : cell.accent ? rgba(0xf2a541) : rgba(0xefeae2))
    if (legends && cell.legend) {
      const s = mac ? cell.legend.mac : cell.legend.win
      text(ctx, s, r.x + r.w / 2, r.y + r.h / 2 + 0.3, s.length > 2 ? 4.2 : 5.5, rgba(0x6b645b))
    }
  }
}

function drawMouse(ctx: Ctx, model: CatModel, now: number) {
  const c = { x: Geo.mouse.x + model.mouseOffset.x, y: Geo.mouse.y + model.mouseOffset.y }
  const r = { x: c.x - 13, y: c.y - 18, w: 26, h: 36 }
  ellipse(ctx, r.x, r.y + 2, r.w, r.h)
  fill(ctx, 'rgba(0,0,0,0.1)')
  ellipse(ctx, r.x, r.y, r.w, r.h)
  fill(ctx, rgba(0xf5f2ec))
  if (now < model.mouseClickUntil) {
    ctx.save()
    ellipse(ctx, r.x, r.y, r.w, r.h)
    ctx.clip()
    ctx.fillStyle = rgba(0xdcd5c9)
    ctx.fillRect(r.x, r.y, r.w / 2, r.h / 2)
    ctx.restore()
  }
  ellipse(ctx, r.x, r.y, r.w, r.h)
  stroke(ctx, rgba(0x9c958b), 1.2)
  line(ctx, [[{ x: c.x, y: r.y + 1 }, { x: c.x, y: c.y - 2 }]])
  stroke(ctx, rgba(0x9c958b), 1)
  roundRect(ctx, { x: c.x - 2, y: r.y + 6, w: 4, h: 7 }, 2)
  fill(ctx, rgba(0xd6a85e))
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
