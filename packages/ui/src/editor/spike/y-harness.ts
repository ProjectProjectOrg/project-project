import { readFileSync } from "node:fs"

import {
  buildEditorFromExtensions,
  getExtensionDependencyFromEditor
} from "@lexical/extension"
import {
  $convertFromMarkdownString,
  $convertToMarkdownString
} from "@lexical/mdast"
import { createYDoc, yCollab, YCollabExtension } from "@lexical/y"
import {
  readYState,
  seedYState,
  type HeadlessYConfig
} from "@lexical/y/headless"
import * as Y from "@y/y"
import { defineExtension, type LexicalWarning } from "lexical"

import { DocExtension } from "./doc-extension"

export const fixture = readFileSync(
  new URL("../fixtures/docs-test-document.md", import.meta.url),
  "utf8"
)

export const warnings: Array<LexicalWarning> = []

export const config = {
  schemaVersion: 1,
  extensions: [DocExtension],
  onWarn: (warning: LexicalWarning) => {
    warnings.push(warning)
  }
} satisfies HeadlessYConfig

export const seed = (markdown: string) =>
  seedYState(config, () => $convertFromMarkdownString(markdown))

export const readMarkdown = (state: Uint8Array) =>
  readYState(state, config, () => $convertToMarkdownString())

export const createClient = (state: Uint8Array) => {
  const doc = createYDoc(state)
  const editor = buildEditorFromExtensions(
    defineExtension({
      name: "spike-client",
      dependencies: [
        DocExtension,
        yCollab({
          doc,
          schemaVersion: 1,
          synced: true,
          onStatus: () => {}
        })
      ]
    })
  )
  const { collab } = getExtensionDependencyFromEditor(
    editor,
    YCollabExtension
  ).output
  return { doc, editor, collab }
}

export const clientMarkdown = (editor: ReturnType<typeof createClient>["editor"]) =>
  editor.read(() => $convertToMarkdownString())

export { Y }
