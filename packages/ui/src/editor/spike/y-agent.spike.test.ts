// @vitest-environment jsdom
import { createYDoc, createYWriter, editYState } from "@lexical/y/headless"
import { describe, expect, it } from "vitest"

import { $applyMarkdown, $replaceAll, $replaceChangedBlocks } from "./agent-write"
import {
  Y,
  clientMarkdown,
  config,
  createClient,
  fixture,
  readMarkdown,
  seed
} from "./y-harness"
import { createNetwork, settle, typeAt } from "./y-network"

const agentFixture = fixture.replace(
  "3. What does `/docs` show in a project with no README yet?",
  "3. What does `/docs` show in a project with no README yet? The agent thinks: an empty README to start from."
)

const room = () => {
  const state = seed(fixture)
  const server = createYDoc(state)
  const client = createClient(state)
  const network = createNetwork([server, client.doc])
  const agent = createYWriter("agent:claude")
  const agentWrites = ($edit: () => void) => {
    const result = editYState(Y.encodeStateAsUpdate(server), config, $edit, {
      writer: agent
    })
    if (result.update !== null) Y.applyUpdate(server, result.update)
  }
  const sync = async () => {
    network.flush()
    await settle()
    network.flush()
    await settle()
    const fromClient = clientMarkdown(client.editor)
    expect(readMarkdown(Y.encodeStateAsUpdate(server))).toBe(fromClient)
    return fromClient
  }
  return { client, agentWrites, sync }
}

describe("an agent rewrites the doc's markdown while someone types elsewhere", () => {
  it("replacing the whole document moves the typing to the start of the document", async () => {
    const { client, agentWrites, sync } = room()
    typeAt(client.editor, "the things nobody should have to ask twice", " TYPEDBYCLIENT")
    agentWrites(() => $replaceAll(agentFixture))
    const out = await sync()
    expect(out).toContain("The agent thinks")
    expect(out).toStartWith("# &#x20;TYPEDBYCLIENTDocs: how project documentation works")
  })

  it("replacing only the changed blocks keeps the typing", async () => {
    const { client, agentWrites, sync } = room()
    typeAt(client.editor, "the things nobody should have to ask twice", " TYPEDBYCLIENT")
    agentWrites(() => $replaceChangedBlocks(agentFixture))
    const out = await sync()
    expect(out).toContain("The agent thinks")
    expect(out).toContain("TYPEDBYCLIENT")
  })

  it("replacing only the changed blocks moves typing in a block the agent changed to the start of that block", async () => {
    const { client, agentWrites, sync } = room()
    typeAt(client.editor, "Should a doc's history show agent edits", " TYPEDBYCLIENT")
    agentWrites(() => $replaceChangedBlocks(agentFixture))
    const out = await sync()
    expect(out).toContain("The agent thinks")
    expect(out).toContain("1. &#x20;TYPEDBYCLIENTDo docs get named blocks")
  })

  it("an unchanged rewrite writes nothing", () => {
    const state = seed(fixture)
    const result = editYState(
      state,
      config,
      () => $replaceChangedBlocks(fixture),
      { writer: createYWriter("agent:claude") }
    )
    expect(result.update).toBeNull()
  })
})

describe("an agent's markdown applied in place, rebuilding only the text of changed lines", () => {
  it("keeps typing in another item of a list the agent changed where it was typed", async () => {
    const { client, agentWrites, sync } = room()
    typeAt(client.editor, "Should a doc's history show agent edits", " TYPEDBYCLIENT")
    agentWrites(() => $applyMarkdown(agentFixture))
    const out = await sync()
    expect(out).toContain("The agent thinks")
    expect(out).toContain("2. Should a doc's history show agent edits TYPEDBYCLIENT apart from people's?")
    expect(out).toContain("1. Do docs get named blocks")
  })

  it("keeps typing in the same paragraph as the agent's change where it was typed", async () => {
    const { client, agentWrites, sync } = room()
    typeAt(client.editor, "nobody should have to ask twice", " TYPEDBYCLIENT")
    agentWrites(() =>
      $applyMarkdown(fixture.replace("the long-lived writing", "the lasting writing"))
    )
    const out = await sync()
    expect(out).toContain(
      "Docs are the lasting writing of a project: scope, decisions, onboarding and the things nobody should have to ask twice TYPEDBYCLIENT. Tickets say"
    )
  })

  it("keeps typing in a table cell while the agent changes another row", async () => {
    const { client, agentWrites, sync } = room()
    typeAt(client.editor, "Tester", " TYPEDBYCLIENT")
    agentWrites(() =>
      $applyMarkdown(
        fixture.replace("| Client          |  yes |  no  |", "| Client          |  no  |  no  |")
      )
    )
    const out = await sync()
    expect(out).toMatch(/\| Tester TYPEDBYCLIENT +\| +yes \| +yes \| +no +\| +no \|/)
    expect(out).toMatch(/\| Client +\| +no +\| +no +\| +no +\| +no \|/)
  })

  it("an unchanged rewrite writes nothing", () => {
    const result = editYState(seed(fixture), config, () => $applyMarkdown(fixture), {
      writer: createYWriter("agent:claude")
    })
    expect(result.update).toBeNull()
  })
})
