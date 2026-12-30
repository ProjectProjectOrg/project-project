import { AppApi } from "@pp/shared"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

import { acceptedCrashes, acceptedRepeats } from "./acceptedRepeats"
import { endpointCases } from "./endpointCases"
import { doubleFire } from "./fire"
import { type App, boot } from "./harness"
import { integrationCases } from "./integrationCases"
import { jobCases } from "./jobCases"
import { recordMail } from "./outbound"
import { routeCases } from "./routeCases"
import { toolCases, writeTools } from "./toolCases"

// oxlint-disable-next-line typescript/no-floating-promises, anti-slop/no-module-mocking -- bun hoists vi.mock above the imports, where it cannot be awaited; the whole app boots here, and it must never open a real mail connection
vi.mock("nodemailer", () => ({
  createTransport: () => ({
    sendMail: async (mail: Readonly<{ to: string }>) => {
      recordMail(mail.to)
    },
    close: () => {}
  })
}))

// oxlint-disable-next-line typescript/no-floating-promises, anti-slop/no-module-mocking -- bun hoists vi.mock above the imports, where it cannot be awaited; the whole app boots here, and it must never open a real Slack socket
vi.mock("@slack/socket-mode", () => ({
  LogLevel: { ERROR: "error" },
  SocketModeClient: class {
    on() {}
    once() {}
    start = async () => {}
    disconnect = async () => {}
  }
}))

const databaseUrl = process.env.PROJECTPROJECT_TEST_DATABASE_URL

const writeEndpoints = Object.entries(AppApi.groups).flatMap(
  ([group, { endpoints }]) =>
    Object.entries(endpoints).flatMap(([name, endpoint]) =>
      endpoint.method === "GET" ? [] : [`${group}.${name}`]
    )
)

const apiCases = { ...endpointCases, ...integrationCases }
const cases = Object.entries({
  ...apiCases,
  ...toolCases,
  ...routeCases,
  ...jobCases
})

const changesNothing = new Set(["tickets.content", "slack oauth form callback"])

const succeeded = ({
  status,
  location
}: Readonly<{ status: number; location: string | null }>) =>
  status < 400 && !/Error=/.test(location ?? "")

describe.skipIf(!databaseUrl)(
  "everything that writes, fired twice at once",
  () => {
    let app: App
    beforeAll(async () => {
      app = await boot(databaseUrl!)
    }, 60_000)
    afterAll(() => app?.dispose())

    it("covers every write endpoint", () => {
      expect(Object.keys(apiCases).toSorted()).toEqual(
        writeEndpoints.toSorted()
      )
    })

    it("covers every write tool", () => {
      expect(Object.keys(toolCases).toSorted()).toEqual(writeTools.toSorted())
    })

    it.each(cases)(
      "%s",
      async (name, prepare) => {
        const { single, replies, changed, extra, missing } = await doubleFire(
          app,
          prepare
        )
        expect(succeeded(single), JSON.stringify(single)).toBe(true)
        expect(changed).toBe(!changesNothing.has(name))
        expect(replies.some(succeeded)).toBe(true)
        expect(
          replies.filter(
            ({ status }) => status >= 500 && !(name in acceptedCrashes)
          )
        ).toEqual([])
        if (name in acceptedRepeats) return
        expect({
          extra,
          missing,
          locations: replies.map(({ location }) => location)
        }).toEqual({
          extra: [],
          missing: [],
          locations: replies.map(() => single.location)
        })
      },
      30_000
    )
  }
)
