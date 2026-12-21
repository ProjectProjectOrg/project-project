import { describe, expect, it } from "bun:test"

import { render, validateResult } from "./perf-report.cjs"

const endpoint = (name: string, p99: number, p99LimitMs: number | null) => ({
  name,
  count: 300,
  p50: 2,
  p95: 4,
  p99,
  errorRate: 0,
  p99LimitMs
})

const result = (
  endpoints: ReadonlyArray<ReturnType<typeof endpoint>>,
  failures: ReadonlyArray<string> = []
) => validateResult({ endpoints, contract: { total: 116, failures } })

describe("perf report", () => {
  it("compares p99 with main and fails an endpoint over its limit", () => {
    const body = render({
      current: result([endpoint("pins_list", 12, 10), endpoint("me", 3, 5)]),
      baseline: result([endpoint("pins_list", 8, 10), endpoint("me", 3, 5)])
    })

    expect(body).toContain("## API latency ❌")
    expect(body).toContain(
      "| ❌ | `pins_list` | 2.00 | **12.00** | +4.00 (+50%) | 10.00 | 0.00% |"
    )
    expect(body).toContain(
      "| ✅ | `me` | 2.00 | 3.00 | ±0.00 (±0%) | 5.00 | 0.00% |"
    )
  })

  it("rejects an endpoint name that would inject markup into the comment", () => {
    expect(() =>
      result([endpoint("me` | [click](https://example.com)", 3, 5)])
    ).toThrow("endpoints[0].name")
  })

  it("lists contract differences inside a fence they can't break out of", () => {
    const body = render({
      current: result([endpoint("me", 3, 5)], ["[me:pm] body changed ```x```"])
    })

    expect(body).toContain("1 of 116 cases no longer match")
    expect(body).toContain("[me:pm] body changed '''x'''")
  })
})
