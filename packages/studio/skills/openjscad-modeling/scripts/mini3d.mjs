// mini3d draw|export|sweep|page. Settings are written name=value, because JSON
// quotes do not survive every shell, PowerShell above all.
const USAGE = `mini3d draw model.js check.png [name=value ...] [--view AZIMUTH,ELEVATION]
mini3d export model.js exports/name [name=value ...]
mini3d sweep model.js
mini3d page model.js index.html ["Title"]`

const [command, ...rest] = process.argv.slice(2)
const files = { draw: "./render.mjs", export: "./export.mjs", sweep: "./export.mjs", page: "./viewer.mjs" }
if (!Object.hasOwn(files, command ?? "")) {
  console.error(USAGE)
  process.exit(2)
}

const isSetting = (arg) => command !== "page" && /^[A-Za-z_$][\w$]*=/.test(arg)
const settings = Object.fromEntries(
  rest.filter(isSetting).map((arg) => {
    const at = arg.indexOf("=")
    const text = arg.slice(at + 1)
    const value = text === "true" ? true : text === "false" ? false : text !== "" && Number.isFinite(Number(text)) ? Number(text) : text
    return [arg.slice(0, at), value]
  }),
)
const plain = rest.filter((arg) => !isSetting(arg))
if (command === "sweep") plain.splice(1, 0, "--sweep")
if (Object.keys(settings).length) plain.splice(2, 0, JSON.stringify(settings))
process.argv = [...process.argv.slice(0, 2), ...plain]
await import(files[command])
