// Markdown → safe HTML, plus a lightweight reveal-style slide splitter for
// reveal.js decks (--- separated). Same libs session-ui uses under the hood.
import { marked } from "marked"
import DOMPurify from "dompurify"

marked.setOptions({ gfm: true, breaks: false })

export function md(src: string): string {
  return DOMPurify.sanitize(marked.parse(src, { async: false }) as string)
}

export type Slide = { body: string; notes: string }

// Split a reveal.js markdown deck on bare --- lines; pull out Notes: blocks.
export function slides(src: string): Slide[] {
  return src
    .split(/^\s*---\s*$/m)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => {
      const idx = chunk.search(/^Notes:/m)
      if (idx === -1) return { body: md(chunk), notes: "" }
      return {
        body: md(chunk.slice(0, idx).trim()),
        notes: chunk.slice(idx).replace(/^Notes:\s*/m, "").trim(),
      }
    })
}

export function isDeck(name: string, src: string): boolean {
  return /slides?\.md$/i.test(name) && /^\s*---\s*$/m.test(src)
}

export function isHtml(name: string): boolean {
  return /\.html?$/i.test(name)
}

// Rendered Markdown reduced to plain text (no symbols, no tags) for the
// plain-text copy mode.
export function plain(src: string): string {
  const el = document.createElement("div")
  el.innerHTML = md(src)
  return (el.textContent || "").replace(/\n{3,}/g, "\n\n").trim()
}

// A tiny script injected into an HTML artifact. It does two jobs:
//   1. Neutralize the History API. The frame is sandboxed with no same-origin,
//      so its origin is opaque (about:srcdoc); a deck calling
//      history.replaceState to sync slide URLs would throw SecurityError.
//      No-op'd, reveal.js still navigates by keys/state — only URL sync is
//      lost, which is invisible in an embedded viewer.
//   2. Route anchor clicks to the default browser via postMessage — the
//      frame's only channel back to the shell (the app's own link handler
//      cannot reach a separate document).
// It must run before the deck's own scripts, so it is injected at the top of
// <head>. postMessage is the only channel out; the frame stays isolated.
const BRIDGE =
  "<script>try{history.replaceState=function(){};history.pushState=function(){};}catch(e){}" +
  "document.addEventListener('click',function(e){" +
  "var a=e.target.closest&&e.target.closest('a');" +
  "if(a&&a.href&&/^https?:/i.test(a.href)){e.preventDefault();" +
  "parent.postMessage({__downes_open:a.href},'*');}},true);<\/script>"

// Inject the bridge at the top of <head> (or <html>) so it runs before the
// artifact's own scripts. A fragment with neither just gets it prepended.
export function htmlDoc(src: string): string {
  if (/<head[^>]*>/i.test(src)) return src.replace(/<head[^>]*>/i, (m) => m + BRIDGE)
  if (/<html[^>]*>/i.test(src)) return src.replace(/<html[^>]*>/i, (m) => m + BRIDGE)
  return BRIDGE + src
}

// Resolve a relative asset against its HTML file, as a studio path. Undefined
// for anything the viewer must not load. Hidden folders are refused: they hold
// the engine's credentials, and a page that pulled one in could read it and
// send it out through a link. Only scripts and styles, never data files.
export function assetPath(page: string, src: string): string | undefined {
  if (!src || /^([a-z][a-z0-9+.-]*:|\/|#)/i.test(src)) return
  const parts = page.split("/").slice(0, -1)
  for (const raw of src.split(/[?#]/)[0].split("/")) {
    const part = decodeURIComponent(raw)
    if (part === "" || part === ".") continue
    if (part === "..") {
      if (!parts.length) return
      parts.pop()
      continue
    }
    if (part.startsWith(".") || /[\\/]/.test(part)) return
    parts.push(part)
  }
  const path = parts.join("/")
  return /\.(m?js|css)$/i.test(path) ? path : undefined
}

// The frame is a srcdoc with an opaque origin, so a page's own lib/three.js has
// nothing to resolve against and never loads. Carry local scripts and styles in
// with the page. Scripts become data: URLs, which keep defer and module order
// and need no escaping. A file that cannot be read is left as it was.
export async function inlineAssets(html: string, page: string, read: (rel: string) => Promise<string>) {
  const doc = new DOMParser().parseFromString(html, "text/html")
  const load = (src: string | null) => {
    try {
      const path = assetPath(page, src ?? "")
      return path ? read(path).catch(() => undefined) : Promise.resolve(undefined)
    } catch {
      return Promise.resolve(undefined) // malformed %-escape
    }
  }
  const scripts = [...doc.querySelectorAll("script[src]")].map(async (el) => {
    const text = await load(el.getAttribute("src"))
    if (text === undefined) return
    el.removeAttribute("integrity")
    el.removeAttribute("crossorigin")
    el.setAttribute("src", "data:text/javascript;charset=utf-8," + encodeURIComponent(text))
  })
  const styles = [...doc.querySelectorAll('link[rel~="stylesheet"][href]')].map(async (el) => {
    const text = await load(el.getAttribute("href"))
    if (text === undefined) return
    const style = doc.createElement("style")
    const media = el.getAttribute("media")
    if (media) style.setAttribute("media", media)
    style.textContent = text.replace(/<\/style/gi, "<\\/style")
    el.replaceWith(style)
  })
  await Promise.all([...scripts, ...styles])
  return "<!doctype html>\n" + doc.documentElement.outerHTML
}
