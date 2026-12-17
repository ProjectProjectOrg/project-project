import { describe, expect, it } from "vitest"

import { pastedTicketMention } from "./ticket-paste"

const origin = "https://pp.example"
const scope = { orgSlug: "acme", slug: "web", projectKey: "AV" }

describe("pastedTicketMention", () => {
  it("turns this project's keys and this org's ticket links into mentions, and leaves other text alone", () => {
    expect(pastedTicketMention("AV-9", scope, origin)).toBe("AV-9")
    expect(pastedTicketMention("UTF-8", scope, origin)).toBeNull()
    expect(
      pastedTicketMention("AV-9", { orgSlug: "acme", slug: "web" }, origin)
    ).toBeNull()
    expect(
      pastedTicketMention(
        `${origin}/orgs/acme/projects/web/tickets/AV-9`,
        scope,
        origin
      )
    ).toBe("AV-9")
    expect(
      pastedTicketMention(
        `${origin}/orgs/acme/projects/infra/tickets/OPS-4`,
        scope,
        origin
      )
    ).toBe("infra/OPS-4")
    expect(
      pastedTicketMention(
        `${origin}/orgs/other/projects/web/tickets/AV-9`,
        scope,
        origin
      )
    ).toBeNull()
    expect(
      pastedTicketMention(
        `${origin}/orgs/acme/projects/web/tickets/%E0%A4%A`,
        scope,
        origin
      )
    ).toBeNull()
    expect(
      pastedTicketMention(
        "https://elsewhere.dev/orgs/acme/projects/web/tickets/AV-9",
        scope,
        origin
      )
    ).toBeNull()
  })
})
