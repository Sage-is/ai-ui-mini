// Run through mini3d: `mini3d draw`.
// Draws a JSCAD model to a PNG so you can look at it. Needs no browser or GPU.
// Without --view it draws four: front, right, top, and front-left from above.
// Azimuth 0 looks from the front (-Y), 90 from the right (+X), 270 from the left.
import fs from "node:fs"
import path from "node:path"
import zlib from "node:zlib"
import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"

const args = process.argv.slice(2)
const at = args.indexOf("--view")
const view = at < 0 ? undefined : args.splice(at, 2)[1]?.split(",").map(Number)
const [model, out, json = "{}"] = args
if (!model || !out || (at >= 0 && (view?.length !== 2 || !view.every(Number.isFinite)))) {
  console.error("Usage: mini3d draw model.js check.png [name=value ...] [--view AZIMUTH,ELEVATION]")
  process.exit(2)
}

const require = createRequire(pathToFileURL(path.resolve(model)))
const { geom3 } = require("@jscad/modeling").geometries
const parts = [require(path.resolve(model)).main(JSON.parse(json))].flat(Infinity)

// One colour per role, in order of first use. Parts without a role share the first.
const COLOURS = [[226, 221, 208], [88, 128, 160], [186, 150, 112], [128, 160, 112], [214, 184, 84], [150, 130, 175]]
const roles = [...new Set(parts.map((p) => p.role))]
const triangles = parts.flatMap((part) =>
  geom3.toPolygons(part).flatMap(({ vertices }) =>
    vertices.slice(2).map((v, i) => ({ v: [vertices[0], vertices[i + 1], v], colour: COLOURS[roles.indexOf(part.role) % COLOURS.length] })),
  ),
)
if (!triangles.length) throw new Error("the model is empty")

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a) => a.map((n) => n / (Math.hypot(...a) || 1))
const min = [Infinity, Infinity, Infinity]
const max = [-Infinity, -Infinity, -Infinity]
for (const { v } of triangles) for (const p of v) for (const i of [0, 1, 2]) {
  min[i] = Math.min(min[i], p[i])
  max[i] = Math.max(max[i], p[i])
}
const middle = min.map((n, i) => (n + max[i]) / 2)

const SAMPLES = 2
const draw = ([azimuth, elevation], width, height) => {
  const w = width * SAMPLES
  const h = height * SAMPLES
  const a = (azimuth * Math.PI) / 180
  const e = (elevation * Math.PI) / 180
  const toEye = [Math.sin(a) * Math.cos(e), -Math.cos(a) * Math.cos(e), Math.sin(e)]
  const right = [Math.cos(a), Math.sin(a), 0]
  const up = cross(toEye, right)
  const light = unit([0, 1, 2].map((i) => toEye[i] - right[i] * 0.7 + up[i] * 0.9))
  const flat = triangles.map(({ v, colour }) => ({
    colour,
    n: unit(cross(v[1].map((x, i) => x - v[0][i]), v[2].map((x, i) => x - v[0][i]))),
    p: v.map((q) => {
      const d = q.map((x, i) => x - middle[i])
      return [dot(d, right), dot(d, up), dot(d, toEye)]
    }),
  }))
  const reach = [0, 1].map((i) => flat.reduce((m, { p }) => Math.max(m, ...p.map((q) => Math.abs(q[i]))), 1e-6))
  const scale = Math.min(w / reach[0], h / reach[1]) * 0.46
  const depth = new Float32Array(w * h).fill(-Infinity)
  const pixels = new Float32Array(w * h * 3).fill(28)
  for (const { p, n, colour } of flat) {
    const [A, B, C] = p.map(([x, y, z]) => [w / 2 + x * scale, h / 2 - y * scale, z])
    const area = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0])
    if (Math.abs(area) < 1e-9) continue
    // Faces seen from behind are red: they mean a part is inside out or open.
    const tint = dot(n, toEye) < -1e-6 ? [220, 40, 40] : colour
    const shade = 0.32 + 0.68 * Math.max(0, dot(n, light))
    const [x0, x1] = [Math.max(0, Math.floor(Math.min(A[0], B[0], C[0]))), Math.min(w - 1, Math.ceil(Math.max(A[0], B[0], C[0])))]
    const [y0, y1] = [Math.max(0, Math.floor(Math.min(A[1], B[1], C[1]))), Math.min(h - 1, Math.ceil(Math.max(A[1], B[1], C[1])))]
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const [px, py] = [x + 0.5, y + 0.5]
      const b = ((px - A[0]) * (C[1] - A[1]) - (py - A[1]) * (C[0] - A[0])) / area
      const c = ((B[0] - A[0]) * (py - A[1]) - (B[1] - A[1]) * (px - A[0])) / area
      if (b < 0 || c < 0 || b + c > 1) continue
      const z = A[2] + b * (B[2] - A[2]) + c * (C[2] - A[2])
      const i = y * w + x
      if (z <= depth[i]) continue
      depth[i] = z
      for (const k of [0, 1, 2]) pixels[i * 3 + k] = tint[k] * shade
    }
  }
  // Darken where the depth jumps, so overlapping parts stay readable.
  const jump = Math.hypot(...max.map((n, i) => n - min[i])) * 0.012
  const image = new Float32Array(width * height * 3)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x
    const edge = (x > 0 && Math.abs(depth[i] - depth[i - 1]) > jump) || (y > 0 && Math.abs(depth[i] - depth[i - w]) > jump)
    const o = (Math.floor(y / SAMPLES) * width + Math.floor(x / SAMPLES)) * 3
    for (const k of [0, 1, 2]) image[o + k] += (pixels[i * 3 + k] * (edge ? 0.35 : 1)) / SAMPLES ** 2
  }
  return image
}

const png = (image, width, height) => {
  const rows = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width * 3; x++) rows[y * (width * 3 + 1) + 1 + x] = image[y * width * 3 + x]
  const table = Array.from({ length: 256 }, (_, n) => Array.from({ length: 8 }).reduce((c) => (c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1), n) >>> 0)
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const size = Buffer.alloc(4)
    size.writeUInt32BE(data.length)
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE((body.reduce((c, b) => table[(c ^ b) & 255] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0)
    return Buffer.concat([size, body, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2], 8)
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

const [W, H] = [1200, 800]
const sheet = view ? draw(view, W, H) : new Float32Array(W * H * 3)
if (!view) {
  const [w, h] = [W / 2, H / 2]
  for (const [i, angles] of [[0, 0], [90, 0], [0, 90], [320, 28]].entries()) {
    const tile = draw(angles, w, h)
    for (let y = 0; y < h; y++) sheet.set(tile.subarray(y * w * 3, (y + 1) * w * 3), ((y + (i >> 1) * h) * W + (i & 1) * w) * 3)
  }
}
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true })
fs.writeFileSync(out, png(sheet, W, H))
console.log(`size ${max.map((n, i) => (n - min[i]).toFixed(1)).join(" x ")} mm, bottom at z ${min[2].toFixed(2)}`)
console.log(view ? `wrote ${out}, seen from ${view.join(", ")}` : `wrote ${out}: top row front, right. Bottom row top, front-left from above.`)
