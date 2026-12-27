// Markdown → safe HTML, plus a lightweight reveal-style slide splitter for
// reveal.js decks (--- separated). Same libs session-ui uses under the hood.
import { marked } from "marked"
import DOMPurify from "dompurify"
import { convertFileSrc } from "@tauri-apps/api/core"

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

// Where the viewer frame loads a studio file from: the artifact:// scheme in
// src-tauri/src/lib.rs. A real URL per file, so a page's own scripts, images and
// modules resolve beside it. The stamp makes re-opening a file show new edits.
export function artifactUrl(path: string, stamp: number): string {
  return convertFileSrc("", "artifact") + path.split("/").map(encodeURIComponent).join("/") + "?v=" + stamp
}
