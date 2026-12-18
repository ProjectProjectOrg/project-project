import {
  $convertFromMarkdownString,
  $convertToMarkdownString
} from "@lexical/mdast"
import {
  createYWriter,
  editYState,
  readYState,
  seedYState,
  type YWriter
} from "@lexical/y/headless"
import { defineExtension } from "lexical"

import { $applyMarkdown } from "./apply-markdown"
import { DOC_SCHEMA_VERSION, DocNodesExtension } from "./doc-nodes"

const HeadlessDocExtension = defineExtension({
  name: "@pp/headless-doc",
  namespace: "ProjectDoc",
  onError: (error) => {
    throw error
  },
  dependencies: [DocNodesExtension]
})

const config = {
  schemaVersion: DOC_SCHEMA_VERSION,
  extensions: [HeadlessDocExtension],
  onWarn: null
}

const writers = new Map<string, YWriter>()

const writerFor = (author: string) => {
  const existing = writers.get(author)
  if (existing !== undefined) return existing
  const writer = createYWriter(author)
  writers.set(author, writer)
  return writer
}

export const seedDoc = (markdown: string) =>
  seedYState(config, () => $convertFromMarkdownString(markdown))

export const readDoc = (state: Uint8Array) =>
  readYState(state, config, () => $convertToMarkdownString())

export const editDoc = (state: Uint8Array, markdown: string, author: string) =>
  editYState(state, config, () => $applyMarkdown(markdown), {
    writer: writerFor(author)
  }).update
