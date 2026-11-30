/** 一只猫的长相。「换班」就是换一只上岗。颜色都是 0xRRGGBB */
export interface Breed {
  name: string
  intro: string
  body: number
  bodyShade: number
  belly: number
  ear: number
  earInner: number
  paw: number
  tail: number
  /** 尾巴上的环纹,null = 纯色尾巴 */
  tailRing: number | null
  /** 暹罗式的脸部重点色,null = 没有面罩 */
  mask: number | null
  /** 下半张脸的白嘴套(橘白虎斑),null = 没有 */
  muzzle: number | null
  eye: number
  nose: number
  line: number
  whisker: [number, number]
  /** 额头虎斑纹的颜色,null = 没有纹 */
  stripe: number | null
  /** 奶牛猫的黑斑 */
  cowPatch: boolean
}

export const BREEDS: Breed[] = [
  {
    name: '暹罗猫', intro: '蓝眼睛,深咖啡色面罩',
    body: 0xf1e8dc, bodyShade: 0xd9c7b2, belly: 0xfbf6ef, ear: 0x4a3226, earInner: 0x6b4a3a, paw: 0x4a3226,
    tail: 0x4a3226, tailRing: null, mask: 0x4a3226, muzzle: null, eye: 0x45b4f5, nose: 0xdba9a4, line: 0x2e1e17,
    whisker: [0xede3d6, 0.85], stripe: null, cowPatch: false,
  },
  {
    name: '黑猫', intro: '一身黑,金色眼睛',
    body: 0x2c2c30, bodyShade: 0x1e1e21, belly: 0x38383d, ear: 0x1e1e21, earInner: 0x4a3a40, paw: 0x1e1e21,
    tail: 0x1e1e21, tailRing: null, mask: null, muzzle: null, eye: 0xf6c744, nose: 0x6b565d, line: 0x111113,
    whisker: [0xbdbdc4, 0.7], stripe: null, cowPatch: false,
  },
  {
    name: '黄粽子', intro: '橘白虎斑,白嘴套白手套',
    body: 0xf3a85c, bodyShade: 0xe38f3f, belly: 0xfffbf5, ear: 0xe38f3f, earInner: 0xf9cba7, paw: 0xfffbf5,
    tail: 0xf0a04b, tailRing: 0xd27a2a, mask: null, muzzle: 0xfffbf5, eye: 0xb9cb4c, nose: 0xe68a8e, line: 0x7a4520,
    whisker: [0x9a7b66, 0.6], stripe: 0xd27a2a, cowPatch: false,
  },
  {
    name: '橘猫', intro: '大橘为重,绿眼睛',
    body: 0xf4aa5e, bodyShade: 0xe08e3e, belly: 0xfde6c8, ear: 0xe08e3e, earInner: 0xf7c9a5, paw: 0xfbe1c2,
    tail: 0xe08e3e, tailRing: null, mask: null, muzzle: null, eye: 0x8cc152, nose: 0xd9777a, line: 0x8a4f22,
    whisker: [0x8a4f22, 0.5], stripe: 0xe08e3e, cowPatch: false,
  },
  {
    name: '奶牛猫', intro: '黑白花,半边脸',
    body: 0xfafaf8, bodyShade: 0xe6e4df, belly: 0xffffff, ear: 0x232325, earInner: 0x4a3a40, paw: 0xffffff,
    tail: 0x232325, tailRing: null, mask: null, muzzle: null, eye: 0x7cc47f, nose: 0xe59aa0, line: 0x3a3a3c,
    whisker: [0x8e8e93, 0.6], stripe: null, cowPatch: true,
  },
  {
    name: '蓝猫', intro: '英短蓝,橙色眼睛',
    body: 0x9ea8b5, bodyShade: 0x828c99, belly: 0xbcc4ce, ear: 0x828c99, earInner: 0xc9a9b0, paw: 0x8a94a1,
    tail: 0x828c99, tailRing: null, mask: null, muzzle: null, eye: 0xf0a43a, nose: 0x6e7380, line: 0x4e5560,
    whisker: [0xe4e8ee, 0.7], stripe: null, cowPatch: false,
  },
]

export const breedAt = (index: number): Breed => BREEDS[((index % BREEDS.length) + BREEDS.length) % BREEDS.length]

/** 头上的装扮 */
export const HATS = ['不戴', '毛线帽', '小皇冠', '蝴蝶结', '耳机', '墨镜'] as const
export enum Hat {
  None,
  Beanie,
  Crown,
  Bow,
  Headphones,
  Sunglasses,
}

/** 0xRRGGBB + 透明度 → CSS 颜色 */
export function rgba(hex: number, alpha = 1): string {
  return `rgba(${(hex >> 16) & 0xff},${(hex >> 8) & 0xff},${hex & 0xff},${alpha})`
}
