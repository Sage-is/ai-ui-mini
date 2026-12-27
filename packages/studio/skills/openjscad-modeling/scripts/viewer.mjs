// Run through mini3d: `mini3d page`.
// Makes one web page that shows a JSCAD model in 3D, with a slider for each
// parameter. The page needs no server, no network and no other files.
// Run it again after every change to the model.
import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"

const [model, out, title = path.basename(path.dirname(path.resolve(model ?? ".")))] = process.argv.slice(2)
if (!model || !out) {
  console.error('Usage: mini3d page model.js index.html ["Title"]')
  process.exit(2)
}

// Collect the model and everything it requires.
const ids = new Map()
const modules = []
const collect = (file) => {
  if (ids.has(file)) return ids.get(file)
  const id = ids.size
  ids.set(file, id)
  const source = fs.readFileSync(file, "utf8")
  if (file.endsWith(".json")) {
    modules[id] = `[function (require, module) { module.exports = ${source} }, {}]`
    return id
  }
  const require = createRequire(file)
  const needs = {}
  for (const [, name] of source.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    let found
    try {
      found = require.resolve(name)
    } catch {
      continue // a require inside a comment
    }
    if (path.isAbsolute(found)) needs[name] = collect(found)
  }
  modules[id] = `[function (require, module, exports) {\n${source}\n}, ${JSON.stringify(needs)}]`
  return id
}
collect(fs.realpathSync(model))

const escape = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>
  * { box-sizing: border-box }
  html, body { height: 100%; margin: 0 }
  body { display: flex; flex-direction: column; font: 15px/1.45 system-ui, sans-serif; color: #26221a; background: #dfe6ea }
  #view { flex: 1 1 auto; min-height: 45vh; position: relative }
  canvas { position: absolute; inset: 0; width: 100%; height: 100%; touch-action: none; cursor: grab }
  #panel { padding: 16px; background: #faf8f4; border-top: 1px solid #d8d0bd; overflow-y: auto; max-height: 50vh }
  h1 { font-size: 20px; margin: 0 0 4px }
  p { margin: 0 0 14px; color: #5c5646; font-size: 13px }
  label { display: flex; justify-content: space-between; gap: 8px; font-weight: 600; font-size: 14px }
  input { width: 100%; margin: 4px 0 14px; accent-color: #6b4a2a }
  button { font: inherit; padding: 6px 12px; border: 1px solid #b9ae96; border-radius: 6px; background: #fff; cursor: pointer }
  #status { margin: 14px 0 0; font-variant-numeric: tabular-nums }
  @media (min-width: 640px) {
    body { flex-direction: row-reverse }
    #panel { width: 270px; flex: none; max-height: none; border-top: 0; border-right: 1px solid #d8d0bd }
  }
</style>
</head>
<body>
<div id="view"><canvas aria-label="3D view of the model"></canvas></div>
<div id="panel">
  <h1>${escape(title)}</h1>
  <p>Drag to turn, scroll or pinch to zoom, Shift and drag to move.</p>
  <div id="controls"></div>
  <button id="reset" type="button">Reset</button>
  <p id="status" role="status"></p>
</div>
<script>
const modules = [${modules.join(",\n").replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--")}]
const loaded = []
const load = (id) => {
  if (loaded[id]) return loaded[id].exports
  const module = loaded[id] = { exports: {} }
  const [run, needs] = modules[id]
  run.call(module.exports, (name) => load(needs[name]), module, module.exports)
  return module.exports
}
const status = document.getElementById('status')
const canvas = document.querySelector('canvas')
const fail = (error) => { status.textContent = 'Problem: ' + error.message }
try { start() } catch (error) { fail(error) }

function start () {
  const { main, getParameterDefinitions = () => [] } = load(0)
  const gl = canvas.getContext('webgl', { antialias: true })
  if (!gl) throw new Error('this browser has 3D graphics (WebGL) turned off')

  const program = gl.createProgram()
  const shader = (type, source) => {
    const s = gl.createShader(type)
    gl.shaderSource(s, source)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s))
    gl.attachShader(program, s)
  }
  shader(gl.VERTEX_SHADER, \`
    attribute vec3 position, normal, colour;
    uniform vec3 target, right, up, eye;
    uniform vec4 lens; // x scale, y scale, distance, reach
    varying vec3 n, c;
    void main () {
      vec3 d = position - target;
      float w = lens.z - dot(d, eye);
      float near = lens.z * 0.02, far = lens.z + lens.w * 4.0;
      gl_Position = vec4(dot(d, right) * lens.x, dot(d, up) * lens.y, (w * (far + near) - 2.0 * far * near) / (far - near), w);
      n = normal; c = colour;
    }\`)
  shader(gl.FRAGMENT_SHADER, \`
    precision highp float;
    uniform vec3 right, up, eye;
    varying vec3 n, c;
    void main () {
      vec3 m = normalize(n);
      float key = max(dot(m, normalize(eye * 0.7 - right * 0.6 + up * 0.8)), 0.0);
      float fill = max(dot(m, normalize(right + eye * 0.4)), 0.0);
      float sky = 0.5 + 0.5 * m.z;
      gl_FragColor = vec4(c * (0.38 + 0.52 * key + 0.16 * fill + 0.12 * sky), 1.0);
    }\`)
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program))
  gl.useProgram(program)
  gl.enable(gl.DEPTH_TEST)
  gl.clearColor(0, 0, 0, 0)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  ;['position', 'normal', 'colour'].forEach((name, i) => {
    const at = gl.getAttribLocation(program, name)
    gl.enableVertexAttribArray(at)
    gl.vertexAttribPointer(at, 3, gl.FLOAT, false, 36, i * 12)
  })
  const place = Object.fromEntries(['target', 'right', 'up', 'eye', 'lens'].map((n) => [n, gl.getUniformLocation(program, n)]))

  const COLOURS = [[0.89, 0.87, 0.82], [0.35, 0.5, 0.63], [0.73, 0.59, 0.44], [0.5, 0.63, 0.44], [0.84, 0.72, 0.33], [0.59, 0.51, 0.69]]
  let count = 0
  let reach = 1
  let middle = [0, 0, 0]
  let view

  const build = () => {
    const parts = [main({ ...values })].flat(Infinity)
    const roles = [...new Set(parts.map((p) => p.role))]
    const data = []
    const min = [Infinity, Infinity, Infinity]
    const max = [-Infinity, -Infinity, -Infinity]
    for (const part of parts) {
      const colour = part.color ? part.color.slice(0, 3) : COLOURS[roles.indexOf(part.role) % COLOURS.length]
      const t = part.transforms
      const move = ([x, y, z]) => [0, 1, 2].map((i) => t[i] * x + t[i + 4] * y + t[i + 8] * z + t[i + 12])
      const mirrored = t[0] * (t[5] * t[10] - t[6] * t[9]) - t[4] * (t[1] * t[10] - t[2] * t[9]) + t[8] * (t[1] * t[6] - t[2] * t[5]) < 0
      for (const polygon of part.polygons) {
        const v = polygon.vertices.map(move)
        if (mirrored) v.reverse()
        for (const p of v) for (const i of [0, 1, 2]) { min[i] = Math.min(min[i], p[i]); max[i] = Math.max(max[i], p[i]) }
        for (let i = 2; i < v.length; i++) {
          const [a, b, c] = [v[0], v[i - 1], v[i]]
          const [u, w] = [b.map((n, k) => n - a[k]), c.map((n, k) => n - a[k])]
          const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
          const size = Math.hypot(...n)
          if (!size) continue
          for (const p of [a, b, c]) data.push(...p, n[0] / size, n[1] / size, n[2] / size, ...colour)
        }
      }
    }
    if (!data.length) throw new Error('the model is empty')
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW)
    count = data.length / 9
    middle = min.map((n, i) => (n + max[i]) / 2)
    reach = Math.hypot(...max.map((n, i) => n - min[i])) / 2
    status.textContent = 'Size: ' + max.map((n, i) => (n - min[i]).toFixed(1)).join(' × ') + ' mm'
    draw()
  }

  const basis = () => {
    const [a, e] = [view.turn, view.tilt]
    const eye = [Math.sin(a) * Math.cos(e), -Math.cos(a) * Math.cos(e), Math.sin(e)]
    const right = [Math.cos(a), Math.sin(a), 0]
    const up = [eye[1] * right[2] - eye[2] * right[1], eye[2] * right[0] - eye[0] * right[2], eye[0] * right[1] - eye[1] * right[0]]
    return { eye, right, up }
  }
  const draw = () => {
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    const [w, h] = [canvas.clientWidth * ratio, canvas.clientHeight * ratio].map(Math.round)
    if (!w || !h) return
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
    gl.viewport(0, 0, w, h)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    const { eye, right, up } = basis()
    const focal = 3.2
    const distance = reach * focal * 1.12 * view.zoom
    const short = Math.min(w, h)
    gl.uniform3fv(place.target, middle.map((n, i) => n + (right[i] * view.x + up[i] * view.y) * reach))
    gl.uniform3fv(place.eye, eye)
    gl.uniform3fv(place.right, right)
    gl.uniform3fv(place.up, up)
    gl.uniform4f(place.lens, (focal * short) / w, (focal * short) / h, distance, reach * view.zoom + reach)
    gl.drawArrays(gl.TRIANGLES, 0, count)
  }

  const values = {}
  const controls = document.getElementById('controls')
  let timer
  const definitions = getParameterDefinitions().filter((d) => typeof (d.initial ?? d.default) === 'number')
  const setters = definitions.map((d) => {
    const initial = d.initial ?? d.default
    const label = document.createElement('label')
    const shown = document.createElement('output')
    const input = document.createElement('input')
    input.type = 'range'
    input.id = 'p-' + d.name
    input.min = d.min ?? 0
    input.max = d.max ?? initial * 2
    input.step = d.step ?? (d.type === 'int' ? 1 : 'any')
    label.htmlFor = input.id
    label.append(d.caption || d.name, shown)
    controls.append(label, input)
    const set = (n) => { input.value = n; values[d.name] = Number(input.value); shown.textContent = input.value }
    input.addEventListener('input', () => {
      set(input.value)
      clearTimeout(timer)
      timer = setTimeout(() => { try { build() } catch (error) { fail(error) } }, 120)
    })
    return () => set(initial)
  })
  const reset = () => {
    setters.forEach((set) => set())
    view = { turn: -0.7, tilt: 0.42, zoom: 1, x: 0, y: 0 }
    build()
  }
  document.getElementById('reset').addEventListener('click', reset)

  const fingers = new Map()
  const spread = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y) }
  const zoom = (by) => { view.zoom = Math.min(4, Math.max(0.15, view.zoom * by)); draw() }
  canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }) })
  canvas.addEventListener('pointermove', (e) => {
    const last = fingers.get(e.pointerId)
    if (!last) return
    const before = fingers.size === 2 ? spread() : 0
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (fingers.size === 2) return zoom(before / Math.max(spread(), 1))
    const [dx, dy] = [e.clientX - last.x, e.clientY - last.y]
    if (e.shiftKey || e.buttons === 2) {
      const scale = (2.3 * view.zoom) / Math.min(canvas.clientWidth, canvas.clientHeight)
      view.x -= dx * scale
      view.y += dy * scale
    } else {
      view.turn -= dx * 0.008
      view.tilt = Math.min(1.57, Math.max(-1.57, view.tilt + dy * 0.008))
    }
    draw()
  })
  for (const name of ['pointerup', 'pointercancel']) canvas.addEventListener(name, (e) => fingers.delete(e.pointerId))
  canvas.addEventListener('contextmenu', (e) => e.preventDefault())
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.0015)) }, { passive: false })
  new ResizeObserver(draw).observe(canvas)
  reset()
}
</script>
</body>
</html>
`
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true })
fs.writeFileSync(out, page)
console.log(`wrote ${out}, ${(page.length / 1024).toFixed(0)} KB. Open it from disk.`)
