// @vitest-environment jsdom
import { readFileSync } from "node:fs"

import { buildEditorFromExtensions } from "@lexical/extension"
import {
  $convertFromMarkdownString,
  $convertToMarkdownString
} from "@lexical/mdast"
import { expect, it } from "vitest"

import { DocExtension } from "./doc-extension"

const fixture = readFileSync(
  new URL("../fixtures/docs-test-document.md", import.meta.url),
  "utf8"
)

it("round-trips the test document through Lexical", () => {
  const editor = buildEditorFromExtensions(DocExtension)
  editor.update(() => $convertFromMarkdownString(fixture), { discrete: true })
  const out = editor.read(() => $convertToMarkdownString())
  expect(out.trimEnd()).toBe(fixture.trimEnd())
})
