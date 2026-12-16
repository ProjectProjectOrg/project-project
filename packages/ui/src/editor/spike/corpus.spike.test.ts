// @vitest-environment jsdom
import { readFileSync, writeFileSync } from "node:fs"

import { buildEditorFromExtensions } from "@lexical/extension"
import {
  $convertFromMarkdownString,
  $convertToMarkdownString
} from "@lexical/mdast"
import { it } from "vitest"

import { DocExtension } from "./doc-extension"

it("normalizes the corpus", () => {
  const files = readFileSync(process.env.CORPUS_LIST ?? "", "utf8").split("\n").filter(Boolean)
  const out: Record<string, string> = {}
  for (const file of files) {
    const editor = buildEditorFromExtensions(DocExtension)
    try {
      editor.update(() => $convertFromMarkdownString(readFileSync(file, "utf8")), { discrete: true })
      out[file] = editor.read(() => $convertToMarkdownString())
    } catch (error) {
      out[file] = `ERROR ${String(error)}`
    }
  }
  writeFileSync(process.env.CORPUS_OUT ?? "", JSON.stringify(out))
})
