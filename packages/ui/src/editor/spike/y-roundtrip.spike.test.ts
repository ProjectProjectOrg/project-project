// @vitest-environment jsdom
import { expect, it } from "vitest"

import {
  clientMarkdown,
  config,
  createClient,
  fixture,
  readMarkdown,
  seed,
  warnings
} from "./y-harness"

it("round-trips the test document through a headless Yjs seed", () => {
  const state = seed(fixture)
  expect(readMarkdown(state).trimEnd()).toBe(fixture.trimEnd())
  expect(warnings).toEqual([])
})

it("round-trips the test document into a bound client editor", () => {
  const client = createClient(seed(fixture))
  expect(clientMarkdown(client.editor).trimEnd()).toBe(fixture.trimEnd())
  expect(config.schemaVersion).toBe(1)
})
