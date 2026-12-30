import * as Predicate from "effect/Predicate"

import type { App, Call, Reply } from "./harness"
import { createWorld, type World } from "./world"

export type Case = (
  world: World
) => Promise<Call | ((copy: 0 | 1) => Promise<Reply>)>

const normalize = (line: string) =>
  line
    .replace(/zq[0-9a-z]{4}qz/gi, "WORLD")
    .replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
      "UUID"
    )
    .replace(
      /\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d(:?\d\d)?)?/g,
      "TIME"
    )
    .replace(/\\?\\x[0-9a-f]{8,}/g, "BYTES")
    .replace(/\b[0-9a-f]{32,}\b/g, "HEX")
    .replace(/[A-Za-z0-9_+-]{20,}={0,2}/g, (run) =>
      /\d|[a-z][A-Z]/.test(run) ? "TOKEN" : run
    )
    .replace(/((?:doc_|parent_)?id"?: "?)[0-9a-z]{8}\b/g, "$1DOC")
    .replace(/"ref": "[0-9A-Za-z]+", "kind": "doc"/g, '"ref": DOC')
    .replace(
      /"(\w*(?:ciphertext|nonce|tag|token|api_key|verifier|user_code|identifier|secret|revision)\w*)": "[^"]*"/g,
      '"$1": SECRET'
    )
    .replace(/"(app_id|team_id)": "[AT]\d+"/g, '"$1": TEAM')
    .replace(/"members": \[[^\]]*\]/g, '"members": MEMBERS')
    .replace(/(jira_migration .*?"revision": )\d+/, "$1N")
    .replace(
      /"cleanup_execution_id": (null|"HEX")/,
      '"cleanup_execution_id": N'
    )
    .replace(/(jira_migration .*"checkpoint": ).*(, "created_at")/, "$1N$2")
    .replace(/\bFB-\d+/g, "FB-N")
    .replace(/^.*FB-N[^]*$/, (ticket) =>
      ticket.replace(/(rank"?: "?)\w+/, "$1RANK")
    )
    .replace(/("key": "FB".*"next_ticket_number": )\d+/, "$1N")
    .replace(/"seq": \d+/g, '"seq": N')
    .replace(/\d{4,}/g, "N")

const count = (lines: ReadonlyArray<string>) => {
  const counts = new Map<string, number>()
  for (const line of lines) counts.set(line, (counts.get(line) ?? 0) + 1)
  return counts
}

const subtract = (from: ReadonlyArray<string>, take: ReadonlyArray<string>) => {
  const counts = count(take)
  return from.filter((line) => {
    const left = counts.get(line) ?? 0
    if (left > 0) counts.set(line, left - 1)
    return left === 0
  })
}

const observe = async (
  app: App,
  prepare: Case,
  copies: ReadonlyArray<0 | 1>
) => {
  const world = await createWorld(app)
  const target = await prepare(world)
  if (!Predicate.isFunction(target))
    await app.cookieOf(target.as ?? world.owner)
  const before = await app.snapshot()
  const replies = await Promise.all(
    copies.map((copy) =>
      Predicate.isFunction(target)
        ? target(copy)
        : app.send({ as: world.owner, ...target })
    )
  )
  const after = await app.snapshot()
  await world.clear()
  return {
    replies,
    delta: [
      ...subtract(after, before).map((line) => `+ ${line}`),
      ...subtract(before, after).map((line) => `- ${line}`)
    ]
      .map(normalize)
      .toSorted()
  }
}

const normalizeReply = ({ status, text, location }: Reply) => ({
  status,
  text: normalize(text),
  location: location === null ? null : normalize(location)
})

export const doubleFire = async (app: App, prepare: Case) => {
  const once = await observe(app, prepare, [0])
  const twice = await observe(app, prepare, [0, 1])
  const [single] = once.replies
  return {
    single: normalizeReply(single),
    replies: twice.replies.map(normalizeReply),
    changed: once.delta.length > 0,
    extra: subtract(twice.delta, once.delta),
    missing: subtract(once.delta, twice.delta)
  }
}
