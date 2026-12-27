#!/usr/bin/env bun
// Rebuilds skills/openjscad-modeling/vendor: the libraries the 3D skill needs,
// as four files the app embeds. Run it to update a version, then commit.
import fs from "fs/promises"
import os from "os"
import path from "path"

const packages = [
  "@jscad/modeling@2.13.0",
  "@jscad/stl-serializer@2.1.23",
  "@jscad/3mf-serializer@2.1.17",
  "@jscad/obj-serializer@2.1.23",
  "manifold-3d@4.0.0",
]
const vendor = path.resolve(import.meta.dir, "../skills/openjscad-modeling/vendor")
const work = await fs.mkdtemp(path.join(os.tmpdir(), "vendor-3d-"))
const modules = path.join(work, "node_modules")
await Bun.write(path.join(work, "package.json"), "{}")
await Bun.$`bun add --exact --ignore-scripts ${packages}`.cwd(work)
await Bun.write(
  path.join(work, "serializers.js"),
  `module.exports = {
    stl: require("@jscad/stl-serializer"),
    threemf: require("@jscad/3mf-serializer"),
    obj: require("@jscad/obj-serializer"),
  }`,
)

await fs.rm(vendor, { recursive: true, force: true })
// Models call require("@jscad/modeling"), and the page embeds the same file.
await Bun.$`bun build ${path.join(modules, "@jscad/modeling/src/index.js")} --format=cjs --target=browser --minify --outfile=${path.join(vendor, "@jscad/modeling/index.js")}`
await Bun.$`bun build ${path.join(work, "serializers.js")} --format=cjs --target=node --minify --outfile=${path.join(vendor, "serializers.cjs")}`
for (const file of ["manifold.js", "manifold.wasm"])
  await Bun.write(path.join(vendor, "manifold-3d", file), Bun.file(path.join(modules, "manifold-3d", file)))

// Every bundled package, with its own licence text.
const manifests = (await Array.fromAsync(new Bun.Glob("**/package.json").scan({ cwd: modules }))).sort()
const licences = await Promise.all(
  manifests.map(async (file) => {
    const info = await Bun.file(path.join(modules, file)).json()
    if (!info.name || !info.version) return []
    const folder = path.join(modules, path.dirname(file))
    const name = (await fs.readdir(folder)).find((entry) => /^licen[cs]e/i.test(entry))
    if (!name) throw new Error(`${info.name} has no licence file`)
    const text = (await Bun.file(path.join(folder, name)).text()).replace(/\r\n/g, "\n").trim()
    return [`${info.name} ${info.version} (${info.license})\n\n${text}\n`]
  }),
)
await Bun.write(path.join(vendor, "LICENSES.txt"), licences.flat().join(`\n${"-".repeat(72)}\n\n`))
await fs.rm(work, { recursive: true, force: true })
