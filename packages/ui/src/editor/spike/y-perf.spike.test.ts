// @vitest-environment jsdom
import { buildEditorFromExtensions } from "@lexical/extension"
import {
  $convertFromMarkdownString,
  $convertToMarkdownString
} from "@lexical/mdast"
import { $getRoot } from "lexical"
import { it } from "vitest"

import { DocExtension } from "./doc-extension"
import { Y, clientMarkdown, createClient, fixture, readMarkdown, seed } from "./y-harness"
import { createNetwork, settle, typeAt } from "./y-network"

const COPIES = Number(process.env.COPIES ?? 47)
const KEYSTROKES = 200
const TARGET = `(copy ${Math.floor(COPIES / 2)})`

const big = Array.from({ length: COPIES }, (_, i) =>
  fixture.replace("the plan of record", `the plan of record (copy ${i})`)
).join("\n\n")

const time = <A>(run: () => A) => {
  const start = performance.now()
  const result = run()
  return [result, performance.now() - start] as const
}

const median = (values: ReadonlyArray<number>) =>
  values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]

const p95 = (values: ReadonlyArray<number>) =>
  values.toSorted((a, b) => a - b)[Math.floor(values.length * 0.95)]

const ms = (value: number) => `${value.toFixed(2)} ms`
const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`

it(`measures the test document ${COPIES} times over`, async () => {
  const plain = buildEditorFromExtensions(DocExtension)
  const [, plainLoad] = time(() =>
    plain.update(() => $convertFromMarkdownString(big), { discrete: true })
  )
  const blocks = plain.read(() => $getRoot().getChildrenSize())
  const plainKeys: Array<number> = []
  for (let k = 0; k < KEYSTROKES; k++)
    plainKeys.push(time(() => typeAt(plain, TARGET, "x"))[1])
  const [, plainExport] = time(() => plain.read(() => $convertToMarkdownString()))

  const [state, seedTime] = time(() => seed(big))
  const [, readTime] = time(() => readMarkdown(state))
  const [a, clientLoad] = time(() => createClient(state))
  const b = createClient(state)
  const network = createNetwork([a.doc, b.doc])

  const keys: Array<number> = []
  const sizes: Array<number> = []
  const applies: Array<number> = []
  a.doc.on("update", (update: Uint8Array) => sizes.push(update.length))
  for (let k = 0; k < KEYSTROKES; k++) {
    keys.push(time(() => typeAt(a.editor, TARGET, "x"))[1])
    applies.push(time(() => network.flush())[1])
  }
  await settle()
  const finalState = Y.encodeStateAsUpdate(a.doc)
  const converged = clientMarkdown(a.editor) === clientMarkdown(b.editor)

  console.table({
    "top-level blocks": blocks,
    "markdown size": kb(big.length),
    "plain Lexical: load markdown": ms(plainLoad),
    "plain Lexical: keystroke median": ms(median(plainKeys)),
    "plain Lexical: keystroke p95": ms(p95(plainKeys)),
    "plain Lexical: export markdown": ms(plainExport),
    "server: seed from markdown": ms(seedTime),
    "server: read back as markdown": ms(readTime),
    "Yjs state, fresh seed": kb(state.length),
    "client: load from Yjs state": ms(clientLoad),
    "client: keystroke median": ms(median(keys)),
    "client: keystroke p95": ms(p95(keys)),
    "update per keystroke, median": `${median(sizes)} B`,
    "peer: apply one keystroke, median": ms(median(applies)),
    [`Yjs state after ${KEYSTROKES} keystrokes`]: kb(finalState.length),
    converged
  })
}, 120_000)
