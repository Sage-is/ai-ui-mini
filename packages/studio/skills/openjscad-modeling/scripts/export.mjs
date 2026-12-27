// Run through mini3d: `mini3d export` and `mini3d sweep`.
// Joins a JSCAD model's parts into one solid, checks it, writes STL, 3MF and OBJ.
// Both check the model at the ends of every parameter. Sweep writes nothing.
import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"
import Module from "../vendor/manifold-3d/manifold.js"
import serializers from "../vendor/serializers.cjs"

const [model, out, json = "{}"] = process.argv.slice(2)
if (!model || !out) {
  console.error("Usage: mini3d export model.js exports/name [name=value ...]\n       mini3d sweep model.js")
  process.exit(2)
}

const require = createRequire(pathToFileURL(path.resolve(model)))
const { modifiers, geometries } = require("@jscad/modeling")
const { geom3 } = geometries
const { main, getParameterDefinitions = () => [] } = require(path.resolve(model))
const wasm = await Module()
wasm.setup()

const toMesh = (part) => {
  const points = []
  const triangles = []
  const seen = new Map()
  const index = (v) => {
    const key = v.map((n) => Math.round(n * 1e5)).join()
    if (!seen.has(key)) {
      seen.set(key, points.length / 3)
      points.push(...v)
    }
    return seen.get(key)
  }
  for (const { vertices } of geom3.toPolygons(part)) {
    for (let i = 1; i < vertices.length - 1; i++) {
      const t = [vertices[0], vertices[i], vertices[i + 1]].map(index)
      if (new Set(t).size === 3) triangles.push(...t)
    }
  }
  return new wasm.Manifold(
    new wasm.Mesh({ numProp: 3, vertProperties: new Float32Array(points), triVerts: new Uint32Array(triangles) }),
  )
}

// Snapping mends the small cracks JSCAD leaves after a cut, but it can also
// break a thin or rotated part that was sound. So try the part as it is first.
const toManifold = (part) => {
  try {
    return toMesh(part)
  } catch {
    return toMesh(modifiers.generalize({ snap: true, triangulate: true }, part))
  }
}

const serialize = (ext, options, solid) =>
  Buffer.concat(serializers[ext].serialize(options, solid).map((d) => Buffer.from(d)))

// Edges that do not join exactly two faces, counted in the finished STL. The
// file is what matters: tiny faces can vanish while it is being written.
const openEdges = (stl) => {
  const uses = new Map()
  for (let at = 84; at + 50 <= stl.length; at += 50) {
    const k = [12, 24, 36].map((o) => [0, 4, 8].map((c) => stl.readFloatLE(at + o + c) + 0).join())
    if (new Set(k).size < 3) continue
    for (const c of [0, 1, 2]) {
      const edge = [k[c], k[(c + 1) % 3]].sort().join("|")
      uses.set(edge, (uses.get(edge) ?? 0) + 1)
    }
  }
  return [...uses.values()].filter((n) => n !== 2).length
}

const build = (params) => {
  const parts = [main(params)].flat(Infinity)
  const flat = parts.filter((p) => !geom3.isA(p)).length
  if (flat) throw new Error(`${flat} of ${parts.length} parts are not 3D solids`)
  const solids = parts.map((part, i) => {
    try {
      return toManifold(part)
    } catch (cause) {
      const role = part.role ? ` (${part.role})` : ""
      throw new Error(
        `part ${i + 1} of ${parts.length}${role} is not a closed solid. If it is a large union, return its parts instead. If it is a thin or curved cut, build it as a slab: see references/complex-builds.md.`,
        { cause },
      )
    }
  })
  // Slivers under 0.01 mm vanish when a file is written and leave open edges.
  const solid = wasm.Manifold.union(solids).simplify(0.01)
  if (solid.isEmpty()) throw new Error("the model is empty")
  const mesh = solid.getMesh()
  const pieces = solid.decompose().length
  const { min, max } = solid.boundingBox()
  const point = (i) => Array.from(mesh.vertProperties.subarray(i * mesh.numProp, i * mesh.numProp + 3))
  const joined = geom3.fromPoints(
    Array.from({ length: mesh.triVerts.length / 3 }, (_, t) => [0, 1, 2].map((c) => point(mesh.triVerts[t * 3 + c]))),
  )
  const stl = serialize("stl", { binary: true }, joined)
  const open = openEdges(stl)
  console.log(`parts ${parts.length}, shells ${pieces}, open edges ${open}, volume ${(solid.volume() / 1000).toFixed(1)} cm3`)
  console.log(`size ${max.map((v, i) => (v - min[i]).toFixed(2)).join(" x ")} mm, bottom at z ${min[2].toFixed(2)}`)
  if (pieces > 1) console.warn(`WARNING: ${pieces} separate pieces. Something floats, or this is meant to be several parts.`)
  if (open) console.warn(`WARNING: ${open} open edges. A slicer may refuse or misread this file.`)
  if (mesh.triVerts.length <= 36) console.warn("WARNING: the finished model is only a plain box. Parts may be hidden inside each other. Look at a drawing.")
  return { joined, stl, pieces, open, shape: `${solid.volume().toFixed(2)} ${min.concat(max).map((v) => v.toFixed(2))}` }
}

const sweep = () => {
  const ranged = getParameterDefinitions().filter((d) => d.min !== undefined && d.max !== undefined)
  const all = (end) => Object.fromEntries(ranged.map((d) => [d.name, d[end]]))
  const cases = [
    {},
    all("min"),
    all("max"),
    ...ranged.flatMap((d) => ["min", "max"].map((end) => ({ [d.name]: d[end] }))),
  ]
  const pieces = new Set()
  const shapes = new Map()
  const bad = cases.filter((params) => {
    console.log(`\n${JSON.stringify(params)}`)
    try {
      const result = build(params)
      pieces.add(result.pieces)
      shapes.set(params, result.shape)
      return result.open > 0
    } catch (error) {
      console.log(`FAILED: ${error.message}`)
      return true
    }
  })
  console.log(`\n${cases.length - bad.length} of ${cases.length} settings give a closed solid`)
  if (pieces.size > 1) console.warn(`WARNING: the number of separate pieces changes: ${[...pieces].join(", ")}`)
  // A slider that moves nothing is a promise the model does not keep.
  const dead = ranged.filter((d) => {
    const seen = cases.filter((params, i) => i === 0 || (i > 2 && d.name in params)).map((params) => shapes.get(params))
    return !seen.includes(undefined) && new Set(seen).size === 1
  })
  for (const d of dead) console.warn(`WARNING: the "${d.name}" setting changes nothing. Fix the model: that part is hidden or missing.`)
  return !bad.length && pieces.size <= 1 && !dead.length
}

if (out === "--sweep") process.exit(sweep() ? 0 : 1)

const { joined, stl, open } = build(JSON.parse(json))
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true })
const files = { stl, "3mf": serialize("threemf", { unit: "millimeter" }, joined), obj: serialize("obj", {}, joined) }
for (const [ext, data] of Object.entries(files)) {
  fs.writeFileSync(`${out}.${ext}`, data)
  console.log(`wrote ${out}.${ext}`)
}
console.log("\nChecking every setting:")
if (!sweep() || open) {
  console.warn("\nNOT FINISHED: fix the warnings above, then export again.")
  process.exitCode = 1
}
