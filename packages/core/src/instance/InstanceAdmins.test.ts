import { describe, expect, it } from "vitest"

import { parseAdminEmails } from "./InstanceAdmins"

describe("parseAdminEmails", () => {
  it("reads a comma-separated list, ignoring case, spaces and empty entries", () => {
    expect(parseAdminEmails(" Luuk@Example.com, ,ops@example.com,")).toEqual(
      new Set(["luuk@example.com", "ops@example.com"])
    )
  })
})
