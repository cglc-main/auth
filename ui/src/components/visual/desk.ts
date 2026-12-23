import { CELLS, KEYS, PRINT, SCENE, TENTACLE_POINTS, VERT } from "./shaders"

/**
 * The desk: a mechanical eye that holds a sheet of paper in a typewriter, drawn with characters.
 *
 * The sheet and the names on the keys are ordinary HTML. The canvas lies over them, lets clicks through and stays
 * empty where the sheet is, so the page works the same without it. Nothing eases: there are 12 poses a second.
 */

export type EyeMode = "idle" | "closed" | "scan" | "ok" | "error"

type Vec3 = [number, number, number]
type Point = [number, number]

export interface DeskParts {
  root: HTMLElement
  canvas: HTMLCanvasElement
  /** The scrolling window that shows the sheet, and the sheet itself. */
  view: HTMLElement
  tape: HTMLElement
  /** Holds the named keys. */
  face: HTMLElement
  gear: HTMLElement
}

const TICK = 80
const SOFTWARE = /swiftshader|llvmpipe|softpipe|basic render/i
/** Characters: blank, three tones, solid, then three kinds of dust. */
const GLYPHS = 8

// The x-ray palette, by the shader's material numbers.
const INK = "#07101d"
const LINE = "#f1fcff"
const HOT = "#ff8fb8"
const HOT_ERROR = "#ff6a52"
const FILL = [
  "#d3f4ff", INK, HOT, "#a9c6dc", "#3d87b3", "#2a5878", "#0f2438",
  "#6a7fd6", "#2fa3a0", "#16324c", "#9fe0f5", "#e4f8ff", HOT, "#153049",
]

const lerp = (a: number, b: number, k: number) => a + (b - a) * k
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const step = (v: number, s: number) => Math.round(v / s) * s
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
const bezier = (p: number[][], t: number, n: number) => {
  const q = 1 - t
  return q * q * q * p[0][n] + 3 * q * q * t * p[1][n] + 3 * q * t * t * p[2][n] + t * t * t * p[3][n]
}

interface Program {
  use: WebGLProgram
  at: Record<string, WebGLUniformLocation | null>
}
interface Target {
  texture: WebGLTexture
  frame: WebGLFramebuffer
  w: number
  h: number
}
interface Box {
  x: number
  y: number
  hw: number
  H: number
  z: number
}

export class Desk {
  private gl: WebGL2RenderingContext
  private programs?: { scene: Program; cells: Program; print: Program }
  private atlas?: { texture: WebGLTexture; cw: number; ch: number }
  private samples?: Target
  private cells?: Target
  private L?: ReturnType<Desk["measure"]>
  private observer: ResizeObserver
  private timer?: ReturnType<typeof setInterval>
  private stop = new AbortController()

  private n = 0
  private mode: EyeMode = "idle"
  private modeTick = 0
  private calm = false
  private pointer?: Point
  private pointerTick = -999
  private look: Point = [0, 0]
  private turn: Point = [0, 0]
  private lids: Point = [0, 0]
  private door = 0
  private spin = 0
  private fed = 0
  private pile = 0.3
  private scrolled = 0
  private hit = 0
  private ball = -1
  private lastKey = -999
  private keysDown: Point = [-99, -99]
  /** Something the eye is pressing: where, and for how many more ticks. */
  private press?: { at: Point; z: number; left: number }
  private tip?: Vec3
  private fence: WebGLSync | null = null
  private late = 0
  private slow = false
  private software: boolean

  constructor(
    private parts: DeskParts,
    private onFail: () => void,
    private onSlow: () => void,
  ) {
    const gl = parts.canvas.getContext("webgl2", { antialias: false, depth: false, powerPreference: "low-power" })
    if (!gl) throw new Error("no WebGL2")
    this.gl = gl
    // Without a graphics card the browser draws on the processor, which the page itself needs.
    const info = gl.getExtension("WEBGL_debug_renderer_info")
    this.software = SOFTWARE.test(String(gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)))
    this.observer = new ResizeObserver(() => this.layout())
    const { signal } = this.stop
    parts.canvas.addEventListener("webglcontextlost", () => this.onFail(), { signal })
    // The sheet starts to roll in with the page itself; the machine is busy until it is out.
    this.lastKey = 0
  }

  /** Compiles the shaders without blocking the page, then draws the first picture. */
  async start() {
    const { gl } = this
    const buffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)

    const linked = [SCENE, CELLS, PRINT].map((source) => this.link(source))
    const parallel = gl.getExtension("KHR_parallel_shader_compile")
    if (parallel) {
      while (linked.some((p) => !gl.getProgramParameter(p, parallel.COMPLETION_STATUS_KHR))) {
        await new Promise((r) => setTimeout(r, 30))
        if (this.stop.signal.aborted || gl.isContextLost()) return
      }
    }
    const [scene, cells, print] = linked.map((p) => this.reflect(p))
    this.programs = { scene, cells, print }

    const { root, view, tape, face } = this.parts
    for (const element of [root, view, tape, face]) this.observer.observe(element)
    this.listen()
    if (this.software) this.slowDown()
    this.layout()
    root.dataset.live = "1"
    this.timer = setInterval(() => this.tick(), TICK)
  }

  destroy() {
    this.stop.abort()
    this.observer.disconnect()
    clearInterval(this.timer)
    delete this.parts.root.dataset.live
    const { gl } = this
    for (const p of Object.values(this.programs ?? {})) gl.deleteProgram(p.use)
    this.drop(this.samples)
    this.drop(this.cells)
    if (this.atlas) gl.deleteTexture(this.atlas.texture)
    this.programs = undefined
  }

  setMode(mode: EyeMode) {
    if (mode === this.mode) return
    this.mode = mode
    this.modeTick = this.n
    this.parts.root.dataset.mode = mode
    if (this.calm) this.still()
  }

  /** Calm: one still picture that follows the state of the page, no animation. */
  setCalm(calm: boolean) {
    this.calm = calm
    if (calm) this.still()
  }

  // ── What the page does ──

  private listen() {
    const { signal } = this.stop
    const passive = { signal, passive: true }
    window.addEventListener(
      "pointermove",
      (e) => {
        this.pointer = [e.clientX, e.clientY]
        this.pointerTick = this.n
      },
      passive,
    )
    // The eye reaches for whatever is pressed. The press itself never waits for it.
    window.addEventListener(
      "click",
      (e) => {
        const target = (e.target as Element).closest?.("button, a, summary, .check")
        if (!target || !this.L) return
        const box = this.local(target)
        const key = this.parts.face.contains(target)
        const inside = e.detail > 0
        const x = inside ? e.clientX - this.origin()[0] : box.x + Math.min(box.w * 0.5, 160)
        const y = inside ? e.clientY - this.origin()[1] : box.y + box.h * 0.5
        this.press = { at: [x, y], z: key ? this.L.keyZ : 0.08, left: 7 }
      },
      { signal, capture: true },
    )
    this.parts.view.addEventListener("input", (e) => this.typed(e.target as HTMLElement), { signal })
    this.parts.view.addEventListener("scroll", () => this.calm && !this.slow && this.still(), passive)
  }

  /** A character was typed: a key goes down and the type ball stands where the caret is. */
  private typed(target: HTMLElement) {
    const L = this.L
    if (!L || !(target instanceof HTMLInputElement) || ["checkbox", "radio"].includes(target.type)) return
    this.lastKey = this.n
    this.hit = 1
    this.fed += 0.02
    this.ball = clamp((this.caret(target)[0] - L.cx) / (L.v.w / 2), -0.95, 0.95)
    this.keysDown = [0, 0].map(() => Math.floor(Math.random() * 15) - 7 + Math.floor(Math.random() * 3) * 40) as Point
  }

  private origin(): Point {
    const r = this.parts.root.getBoundingClientRect()
    return [r.left, r.top]
  }

  private local(element: Element) {
    const [x, y] = this.origin()
    const b = element.getBoundingClientRect()
    return { x: b.left - x, y: b.top - y, w: b.width, h: b.height }
  }

  /** Roughly where the caret of a field is. The font is monospaced; a password only ever counts as its dots. */
  private caret(input: HTMLInputElement): Point {
    const b = this.local(input)
    return [b.x + Math.min(b.w, 16 + input.value.length * 10), b.y + b.h / 2]
  }

  /** What the eye looks at: the thing being pressed, the field in use, the pointer, or the sheet. */
  private target(): Point {
    const L = this.L!
    if (this.press) return this.press.at
    const field = document.activeElement
    if (this.n - this.pointerTick < 12 && this.pointer) return this.fromPage(this.pointer)
    if (field instanceof HTMLInputElement && this.parts.view.contains(field)) return this.caret(field)
    if (this.n - this.pointerTick < 60 && this.pointer) return this.fromPage(this.pointer)
    return [L.v.x + L.v.w * 0.35, L.v.y + L.v.h * 0.45]
  }

  private fromPage([x, y]: Point): Point {
    const [left, top] = this.origin()
    return [x - left, y - top]
  }

  // ── Where things stand. Everything is measured on the screen and then pushed to its own depth. ──

  private measure(W: number, H: number) {
    const { view, face } = this.parts
    const small = W < 1000
    // The sheet rolls in with a transform, which offsets ignore: this is where it will rest.
    const slot = view.parentElement!
    const v = { x: slot.offsetLeft, y: slot.offsetTop, w: view.offsetWidth, h: slot.clientHeight }
    const s = small ? 0.62 : clamp(H / 900, 0.78, 1.1)
    const cx = v.x + v.w / 2
    const type = v.y + v.h
    const cam = { x: small ? cx : W * 0.5, y: v.y + v.h * 0.24, d: small ? 620 : 1000 }
    const un = (x: number, y: number, z: number): Vec3 => {
      const k = (cam.d - z * 100) / cam.d
      return [(cam.x + (x - cam.x) * k) / 100, -(cam.y + (y - cam.y) * k) / 100, z]
    }
    const pr = ([x, y, z]: Vec3): Point => {
      const k = cam.d / (cam.d - z * 100)
      return [cam.x + (x * 100 - cam.x) * k, cam.y + (-y * 100 - cam.y) * k]
    }
    const O: Point = [cx / 100, -type / 100]
    const py = type + (face.offsetTop + face.offsetHeight - type) * 0.45

    // The named keys, and the slope they stand on.
    const keyZ = small ? 0.5 : 1.15 * s
    const k = (cam.d - keyZ * 100) / cam.d
    const keys = [...face.querySelectorAll<HTMLElement>("a, button")].slice(0, KEYS).map((key) => {
      const [w, h] = [key.offsetWidth, key.offsetHeight]
      const c = un(face.offsetLeft + key.offsetLeft + w / 2, face.offsetTop + key.offsetTop + h / 2, keyZ)
      return { x: c[0] - O[0], y: c[1] - O[1], w: (w / 200) * k, h: (h / 200) * k }
    })
    const key = keys[0] ?? { x: 0, y: -1, w: 1, h: 0.2 }
    const slope = (y: number) => keyZ - 0.3 * s - (y - key.y) * 0.62
    const b0 = -0.34 * s
    const b1 = key.y - key.h - 0.06 * s
    const bed = [b0, slope(b0), b1, slope(b1)]
    const deck = Math.hypot(key.y + key.h - b0, slope(key.y + key.h) - bed[1])
    const mw = Math.max(v.w / 200, ...keys.map((q) => Math.abs(q.x) + q.w)) + (small ? 0.2 : 0.34 * s)
    const rows = clamp(Math.floor((deck - 0.34 * s) / (0.27 * s)), 0, 4)

    // The eye hovers on the left, the safe stands under it, the shredder on the far side. On a narrow screen all
    // three look over the top of the sheet.
    const floor = -(H + (small ? 200 : 26)) / 100
    const put = (px: number, w: number, h: number, z: number, bottom?: number): Box => {
      const q = (cam.d - z * 100) / cam.d
      const y = bottom === undefined ? floor : un(0, bottom, z)[1]
      return { x: un(px, 0, z)[0], y, hw: (w / 200) * q, H: (h / 100) * q, z }
    }
    const rest = W - v.x - v.w
    const sw = clamp(rest * 0.6, 72, 150)
    const eye = small
      ? { x: W * 0.5, y: v.y * 0.45, k: v.y * 0.37, z: 0.3 }
      : { x: v.x * 0.47, y: Math.max(H * 0.29, v.x * 0.36), k: Math.min(v.x * 0.345, H * 0.2), z: 0.3 }
    const nw = v.x * 0.52
    const safe = small
      ? put(W * 0.13, W * 0.19, v.y * 0.5, -2.2, v.y + 4)
      : put(v.x * 0.4, nw, Math.min(nw * 1.12, H * 0.34), -1.5)
    const shr = small
      ? put(W * 0.865, W * 0.19, v.y * 0.56, -2.6, v.y + 4)
      : put(W - rest * 0.5 + 8, sw, Math.min(H * 0.4, sw * 3.4), -1.1)

    const gr = small ? 13 : clamp(rest * 0.29, 34, 48)
    const gz = 0.5
    const gx = W - gr * (small ? 1.5 : 1.45)
    const gy = gr * (small ? 1.5 : 1.34)
    const pair = small ? 3.3 : -1.4
    return {
      W, H, small, v, s, cx, type, cam, un, pr, O, py, keys, keyZ, bed, mw, rows, floor, eye, safe, shr, pair,
      gear: [...un(gx, gy, gz), (gr / 100) * ((cam.d - gz * 100) / cam.d)],
      gearAt: [gx, gy, gr] as const,
      feed: [-v.w / 200 - (small ? 0.02 : 0.44 * s), small ? 0.3 : 1.02 * s, small ? -0.3 : -0.34 * s],
      period: parseFloat(getComputedStyle(this.parts.root).getPropertyValue("--lh")) * 0.04 || 0.96,
    }
  }

  private layout() {
    const { root, gear, canvas } = this.parts
    const [W, H] = [root.clientWidth, root.clientHeight]
    if (!W || !H || !this.programs) return
    const L = (this.L = this.measure(W, H))

    // The button behind the gear covers both wheels.
    const [gx, gy, gr] = L.gearAt
    const [dx, dy] = [Math.cos(L.pair) * gr * 1.8, -Math.sin(L.pair) * gr * 1.8]
    const x0 = Math.min(gx - gr * 1.24, gx + dx - gr, W - 48)
    const y1 = Math.max(gy + gr * 1.24, gy + dy + gr, 48)
    Object.assign(gear.style, { left: `${x0}px`, top: "0px", width: `${W - x0}px`, height: `${y1}px` })

    // A character is a whole number of dots wide, so the tones stay even.
    const dpr = Math.min(devicePixelRatio || 1, 2)
    const cw = Math.max(1, Math.round((L.small ? 1 : 1.75) * dpr)) * 4
    const ch = cw * 1.5
    const [cols, rows] = [Math.ceil((W * dpr) / cw), Math.ceil((H * dpr) / ch)]
    if (canvas.width !== cols * cw || canvas.height !== rows * ch || !this.samples) {
      canvas.width = cols * cw
      canvas.height = rows * ch
      canvas.style.width = `${canvas.width / dpr}px`
      canvas.style.height = `${canvas.height / dpr}px`
      this.drop(this.samples)
      this.drop(this.cells)
      this.samples = this.makeTarget(cols * 2, rows * 3, true)
      this.cells = this.makeTarget(cols, rows, false)
    }
    if (this.atlas?.cw !== cw) this.makeAtlas(cw, ch)
    this.still()
  }

  // ── One tick ──

  /** Puts everything at once where it is going, and draws. */
  private still() {
    if (!this.L) return
    this.pose(1)
    this.draw()
  }

  private tick() {
    if (document.hidden || this.calm || !this.L) return
    if (!this.keepsUp()) return
    this.n++
    const { gear, view } = this.parts
    const busy = this.n - this.lastKey < 8 || this.mode === "scan"
    this.spin += busy || gear.matches(":hover, :focus-visible") ? 0.131 : this.n % 2 ? 0.0654 : 0
    // Turning the sheet turns the roller and feeds the shredder.
    const rolled = Math.abs(view.scrollTop - this.scrolled) / 100
    this.scrolled = view.scrollTop
    this.fed += rolled
    if (rolled) this.pile = this.pile >= 1 ? 0.2 : this.pile + 0.01
    if (this.mode === "scan") {
      this.ball = Math.sin(this.n * 1.3) * 0.9
      this.fed += 0.12
    } else if (this.n - this.lastKey > 14) this.ball = -1
    if (this.n > this.lastKey + 1) {
      this.hit = 0
      this.keysDown = [-99, -99]
    }
    this.pose(0.5)
    if (this.press && --this.press.left <= 0) this.press = undefined
    this.draw()
  }

  /**
   * A picture the GPU has not finished by the next tick is late. A device that is late again and again gets the
   * still picture for good: the form matters more than the eye.
   */
  private keepsUp() {
    const { gl } = this
    if (this.fence) {
      if (gl.clientWaitSync(this.fence, 0, 0) === gl.TIMEOUT_EXPIRED) {
        if (++this.late > 24) this.slowDown()
        return false
      }
      gl.deleteSync(this.fence)
      this.fence = null
    }
    this.late = Math.max(0, this.late - 0.5)
    return true
  }

  private slowDown() {
    this.slow = true
    this.calm = true
    this.onSlow()
  }

  /** Moves the eye towards what it should be doing: k = 1 is all the way. */
  private pose(k: number) {
    const L = this.L!
    const { n, mode } = this
    const since = n - this.modeTick
    const [tx, ty] = this.target()
    let look: Point = [clamp((tx - L.eye.x) / (L.W * 0.4), -1, 1), clamp((L.eye.y - ty) / (L.H * 0.45), -1, 1)]
    // [upper, lower]: 1 is shut
    let lids: Point = [0.12, 0]
    if (!this.calm && n % 58 < 2) lids = [1, 0.6]
    if (mode === "closed") lids = [1, 1]
    if (mode === "scan") {
      lids = [0.36, 0.36]
      if (!this.calm) look = [Math.sin(n * 0.55), look[1]]
    }
    if (mode === "error") lids = [0.52, 0.1]
    if (mode === "ok") lids = [0, 0.62]
    const near = (from: number, to: number, q = k) => (Math.abs(to - from) < 0.02 ? to : lerp(from, to, q))
    this.look = [near(this.look[0], look[0]), near(this.look[1], look[1])]
    this.turn = [near(this.turn[0], look[0], k * 0.6), near(this.turn[1], look[1], k * 0.6)]
    this.lids = [near(this.lids[0], lids[0], Math.max(k, 0.7)), near(this.lids[1], lids[1], Math.max(k, 0.7))]
    this.door = near(this.door, mode === "ok" ? 1 : 0, k * 0.5)

    const goal = this.press && this.n + this.press.left > 0 && this.press.left > 2
      ? L.un(...this.press.at, this.press.z + 0.1)
      : this.restingTip()
    this.tip = this.tip && k < 1 ? (this.tip.map((v, i) => lerp(v, goal[i], 0.62)) as Vec3) : goal
    if (mode === "error" && since < 12 && !this.calm) this.turn = [this.turn[0] + (since % 2 ? 0.3 : -0.3), this.turn[1]]
  }

  /** On the knob of the machine; on a narrow screen, on the other top corner of the sheet. */
  private restingTip(): Vec3 {
    const { small, v, un, type, s } = this.L!
    return small ? un(v.x + v.w * 0.8, v.y + 9, 0.2) : un(v.x - 46 * s, type - 24 * s, 0.35)
  }

  private bob() {
    const L = this.L!
    return this.calm ? 0 : step(Math.sin(this.n * 0.13) * L.eye.k * 0.07, 1)
  }

  private tentacles(eye: Vec3, k: number) {
    const L = this.L!
    const t = this.calm ? 0 : this.n * 0.16
    const holding = L.small ? L.un(L.v.x + L.v.w * 0.2, L.v.y + 9, 0.2) : L.un(L.v.x + 15, L.v.y + L.v.h * 0.3, 0.18)
    const tips: [Vec3, Vec3] = [holding, this.tip!]
    const points: number[] = []
    const centre: number[] = []
    const half: number[] = []
    tips.forEach((tip, i) => {
      const side = L.small && i === 0 ? -1 : 1
      const root = [eye[0] + side * k * (i ? 0.3 : 0.5), eye[1] - k * (i ? 0.52 : 0.34), eye[2] + k * (i ? 0.3 : 0.1)]
      const far = Math.hypot(tip[0] - root[0], tip[1] - root[1])
      const wave = Math.sin(t + i * 2) * k * 0.12
      const path = L.small
        ? [root, [root[0] + side * k * 0.6, root[1] - k * 0.5 + wave, root[2] + 0.2], [tip[0] - side * k * 0.1, tip[1] + k * 0.7, tip[2] + 0.25], tip]
        : [
            root,
            [root[0] + k * 0.15, root[1] - far * (i ? 0.42 : 0.3) + wave, root[2] + 0.25],
            [tip[0] - far * (i ? 0.42 : 0.36), tip[1] - (i ? -0.1 : 0.45) * k + wave, tip[2] + 0.35],
            tip,
          ]
      const own = Array.from({ length: TENTACLE_POINTS }, (_, j) =>
        [0, 1, 2].map((axis) => bezier(path, j / (TENTACLE_POINTS - 1), axis)),
      )
      for (let axis = 0; axis < 3; axis++) {
        const all = own.map((p) => p[axis])
        const [lo, hi] = [Math.min(...all), Math.max(...all)]
        centre.push((lo + hi) / 2)
        half.push((hi - lo) / 2 + k * 0.16)
      }
      points.push(...own.flat())
    })
    return { points, centre, half }
  }

  /** The used paper: out of the top of the sheet, one big bend, and down into the shredder. As two edges. */
  private loose(): [number[], number[]] {
    const L = this.L!
    const { shr, v, pr } = L
    const jump = this.hit ? (this.n % 2 ? 4 : -3) : 0
    const top = L.O[1] + v.h / 100
    const slot = shr.y + shr.H - 0.1
    const hw = shr.hw * 0.78
    const edge = (x: number) => pr([L.O[0] + (x * v.w) / 200, top, 0])
    const mouthL = pr([shr.x - hw, slot, shr.z + hw * 0.3])
    const mouthR = pr([shr.x + hw, slot, shr.z - hw * 0.3])
    const A: number[] = []
    const B: number[] = []
    if (L.small) {
      const [q, r] = [edge(0.1), edge(1)]
      const y = Math.min(mouthL[1], mouthR[1]) - 30 + jump
      const a = [q, [q[0], q[1] - 20], [mouthL[0], y], mouthL]
      const b = [r, [r[0], r[1] - 20], [mouthR[0], y], mouthR]
      let length = 0
      let last: Point | undefined
      for (let i = 0; i <= 24; i++) {
        const t = i / 24
        const u = [bezier(a, t, 0), bezier(a, t, 1)]
        const w = [bezier(b, t, 0), bezier(b, t, 1)]
        const middle: Point = [(u[0] + w[0]) / 2, (u[1] + w[1]) / 2]
        if (last) length += Math.hypot(middle[0] - last[0], middle[1] - last[1]) / 100
        last = middle
        A.push(u[0] / 100, -u[1] / 100, lerp(-0.2, shr.z, t))
        B.push(w[0] / 100, -w[1] / 100, length)
      }
    } else {
      // It rolls over a crest, and its reverse comes down behind it. The first 12 points are the front (left edge
      // and crest, right edge), the other 13 the reverse (outer edge, inner edge).
      const [l, r] = [edge(-1), edge(1)]
      const w = r[0] - l[0]
      const up = l[1] * 0.8
      const gap = mouthR[0] - r[0]
      const C = [r[0] + clamp(gap * 0.13, 8, 26), l[1] - up * 0.74 + jump]
      const D = [C[0] - 26, C[1] + 24]
      const paths = [
        [l, [l[0] + w * 0.012, l[1] - up * 1.22 + jump], [l[0] + w * 0.66, l[1] - up * 1.34 + jump], C],
        [r, [r[0] + 1, r[1] - up * 0.34], [C[0] - 3, C[1] + up * 0.22], C],
        [C, [lerp(C[0], mouthR[0], 0.62), C[1] + up * 0.1], [mouthR[0] + gap * 0.06, lerp(C[1], mouthR[1], 0.34)], mouthR],
        [D, [r[0] - 22, r[1] + 10], [mouthL[0] - gap * 0.1, lerp(r[1], mouthL[1], 0.4)], mouthL],
      ]
      for (let i = 0; i <= 24; i++) {
        const front = i < 12
        const t = front ? i / 11 : (i - 12) / 12
        const [a, b] = front ? [paths[0], paths[1]] : [paths[2], paths[3]]
        A.push(bezier(a, t, 0) / 100, -bezier(a, t, 1) / 100, front ? lerp(-0.02, -0.22, t) : lerp(-0.4, shr.z, t))
        B.push(bezier(b, t, 0) / 100, -bezier(b, t, 1) / 100, i / 10)
      }
    }
    return [[...A, 0, 0, 0], [...B, 0, 0, 0]]
  }

  // ── Drawing ──

  private draw() {
    const { gl, L, programs, samples, cells, atlas, n } = this
    if (!L || !programs || !samples || !cells || !atlas || !this.tip) return
    const { canvas, view, face } = this.parts
    const { s, cam, v, safe, shr } = L
    const dpr = Math.min(devicePixelRatio || 1, 2)
    const t = this.calm ? 0.6 : n * 0.08
    const shake = this.mode === "error" && n - this.modeTick < 12 && !this.calm ? (n % 2 ? 9 : -9) : 0
    const eye = L.un(L.eye.x + shake, L.eye.y + this.bob(), L.eye.z)
    const size = (L.eye.k / 100) * ((cam.d - L.eye.z * 100) / cam.d)
    const lit = [...face.querySelectorAll("a, button")].findIndex((key) => key.getAttribute("aria-current") === "true")

    let { use, at } = programs.scene
    const f = (name: string, ...x: number[]) => {
      if (x.length === 1) gl.uniform1f(at[name], x[0])
      else if (x.length === 2) gl.uniform2f(at[name], x[0], x[1])
      else if (x.length === 3) gl.uniform3f(at[name], x[0], x[1], x[2])
      else gl.uniform4f(at[name], x[0], x[1], x[2], x[3])
    }
    gl.useProgram(use)
    gl.bindFramebuffer(gl.FRAMEBUFFER, samples.frame)
    gl.viewport(0, 0, samples.w, samples.h)
    f("uRes", samples.w, samples.h)
    f("uView", canvas.width / dpr / 100, canvas.height / dpr / 100)
    f("uCam", cam.x / 100, -cam.y / 100, cam.d / 100)
    f("uT", t)
    f("uSmall", L.small ? 1 : 0)

    f("uEye", ...eye, size)
    f("uRot", (L.small ? 0 : 0.34) + this.turn[0] * 0.5, 0.06 - this.turn[1] * 0.3, this.mode === "error" ? 0.14 : 0)
    f("uLook", ...this.look)
    f("uLid", ...this.lids)
    const arms = this.tentacles(eye, size)
    gl.uniform3fv(at.uTen, arms.points)
    gl.uniform3fv(at.uTenC, arms.centre)
    gl.uniform3fv(at.uTenH, arms.half)
    f("uTenR", size * (L.small ? 0.1 : 0.085))

    f("uRig", L.cx / 100, -L.py / 100, 0, -(L.py - L.type) / 100)
    f("uPap", v.w / 200, v.w / 200 + 0.02, v.h / 100, -0.26 * s)
    f("uMac", L.mw, 0, s, L.bed[3] + 1.5)
    f("uBed", ...L.bed)
    f("uKeyN", L.rows, Math.floor((L.mw - 0.6 * s) / (0.33 * s)), ...this.keysDown)
    const keys = new Float32Array(KEYS * 4)
    const depths = new Float32Array(KEYS)
    L.keys.forEach((key, i) => {
      const down = i === lit
      keys.set([key.x, key.y - (down ? 0.05 * s : 0), key.w, key.h], i * 4)
      depths[i] = L.keyZ - (down ? 0.14 * s : 0)
    })
    gl.uniform4fv(at.uKey, keys)
    gl.uniform1fv(at.uKeyZ, depths)
    gl.uniform1i(at.uLit, lit)
    f("uFeedAt", ...L.feed)
    f("uStack", 0.8)
    f("uBall", this.ball <= -1 ? -v.w / 200 - 0.12 * s : this.ball * (v.w / 200 - 0.12))
    f("uHit", this.hit)
    f("uFeed", this.fed % 1000)
    f("uTurn", this.fed * 3.2)

    const eating = this.mode === "scan" || n - this.lastKey < 3
    f("uSafe", safe.x, safe.y, safe.hw, safe.H)
    f("uDoor", this.door)
    f("uShr", shr.x + (eating && !this.calm ? (n % 2 ? 0.015 : -0.015) : 0), shr.y, shr.hw, shr.H)
    f("uFloor", L.floor, safe.z, shr.z)
    f("uPile", step(this.pile, 0.02))
    f("uSpill", eating ? 1 : 0)
    f("uLamp", eating && n % 4 > 1 ? 0 : 1)
    f("uGear", ...L.gear)
    f("uSpin", this.spin)
    f("uPair", L.pair)
    const [A, B] = this.loose()
    gl.uniform3fv(at.uA, A)
    gl.uniform3fv(at.uB, B)
    f("uTop", (v.h - view.scrollTop) / 100)
    f("uPer", L.period)
    gl.drawArrays(gl.TRIANGLES, 0, 3)

    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, samples.texture)
    gl.generateMipmap(gl.TEXTURE_2D)
    ;({ use, at } = programs.cells)
    gl.useProgram(use)
    gl.bindFramebuffer(gl.FRAMEBUFFER, cells.frame)
    gl.viewport(0, 0, cells.w, cells.h)
    gl.uniform1i(at.uS, 0)
    f("uGrid", cells.w, cells.h)
    f("uTk", 0.7)
    gl.drawArrays(gl.TRIANGLES, 0, 3)

    ;({ use, at } = programs.print)
    gl.useProgram(use)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.bindTexture(gl.TEXTURE_2D, cells.texture)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, atlas.texture)
    gl.uniform1i(at.uC, 0)
    gl.uniform1i(at.uAt, 1)
    f("uGrid", cells.w, cells.h)
    f("uCell", atlas.cw, atlas.ch)
    f("uH", canvas.height)
    const hot = this.mode === "error" ? HOT_ERROR : HOT
    gl.uniform3fv(at.uInk, rgb(INK))
    gl.uniform3fv(at.uLine, rgb(LINE))
    gl.uniform3fv(at.uFill, FILL.flatMap((colour) => rgb(colour === HOT ? hot : colour)))
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    if (!this.calm && !this.fence) this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    gl.flush()
  }

  private link(fragment: string) {
    const { gl } = this
    const program = gl.createProgram()
    for (const [type, source] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      gl.attachShader(program, shader)
    }
    gl.bindAttribLocation(program, 0, "a")
    gl.linkProgram(program)
    return program
  }

  private reflect(program: WebGLProgram): Program {
    const { gl } = this
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const logs = gl.getAttachedShaders(program)?.map((shader) => gl.getShaderInfoLog(shader))
      throw new Error([gl.getProgramInfoLog(program), ...(logs ?? [])].join("\n"))
    }
    const at: Program["at"] = {}
    for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
      const name = gl.getActiveUniform(program, i)!.name.replace("[0]", "")
      at[name] = gl.getUniformLocation(program, name)
    }
    return { use: program, at }
  }

  private makeTexture(filter: number) {
    const { gl } = this
    const texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return texture
  }

  private makeTarget(w: number, h: number, mipmaps: boolean): Target {
    const { gl } = this
    const texture = this.makeTexture(mipmaps ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    const frame = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
    return { texture, frame, w, h }
  }

  private drop(target?: Target) {
    if (!target) return
    this.gl.deleteTexture(target.texture)
    this.gl.deleteFramebuffer(target.frame)
  }

  /** The characters, dot by dot. The dots of a tone tile across cells, so a tone has no seams. */
  private makeAtlas(cw: number, ch: number) {
    const { gl } = this
    const width = cw * GLYPHS
    const pixels = new Uint8Array(width * ch * 4)
    const dot = cw / 4
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < width; x++) {
        const glyph = Math.floor(x / cw)
        const [q, r] = [Math.floor((x % cw) / dot), Math.floor(y / dot)]
        const [oddX, oddY] = [q % 2, r % 2]
        const on = [
          false, // blank
          !oddX && !oddY, // ░
          oddX === oddY, // ▒
          !(oddX && oddY), // ▓
          true, // █
          q === 1 && r === 4, // .
          q === 1 && (r === 1 || r === 4), // :
          r === 2 && q < 3, // -
        ][glyph]
        if (on) pixels.fill(255, (y * width + x) * 4, (y * width + x) * 4 + 4)
      }
    }
    if (this.atlas) gl.deleteTexture(this.atlas.texture)
    const texture = this.makeTexture(gl.NEAREST)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, ch, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    this.atlas = { texture, cw, ch }
  }
}
