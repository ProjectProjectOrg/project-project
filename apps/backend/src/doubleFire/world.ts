// @effect-diagnostics-next-line nodeBuiltinImport:off
import { readFile, rm, writeFile } from "node:fs/promises"

import * as Predicate from "effect/Predicate"

import type { App, Call, Json } from "./harness"

type Reply = Readonly<{ [key: string]: Json }>

const idOf = (reply: Reply, key = "id") => {
  const id = reply[key]
  if (!Predicate.isString(id) && !Predicate.isNumber(id))
    throw new Error(`No ${key} in ${JSON.stringify(reply)}`)
  return String(id)
}

let worlds = 0

export const createWorld = async (app: App) => {
  const tag = `zq${(++worlds).toString(36).padStart(4, "0")}qz`
  const sql = (text: string, values: ReadonlyArray<string | null> = []) =>
    app.pool.query<Record<string, string>>(text, [...values])
  const user = async (name: string, role: string | null) => {
    const id = `${tag}-${name}`
    await sql(
      `insert into "user" (id,name,email,email_verified,username) values ($1,$1,$2,true,$1)`,
      [id, `${id}@example.test`]
    )
    if (role !== null)
      await sql(
        "insert into member (id,organization_id,user_id,role,created_at) values ($1,$2,$1,$3,now())",
        [id, tag, role]
      )
    return id
  }
  await sql(
    "insert into organization (id,name,slug,created_at) values ($1,$1,$1,now())",
    [tag]
  )
  const owner = await user("owner", "owner")
  const dev = await user("dev", "member")
  const outsider = await user("outsider", null)
  const org = `/api/orgs/${tag}`
  const project = `${org}/projects/alpha`

  const ok = async (call: Call) => {
    const { status, text } = await app.send({ as: owner, ...call })
    if (status >= 400)
      throw new Error(`Setup ${call.method} ${call.path}: ${status} ${text}`)
    const reply: Reply = text.startsWith("{") ? JSON.parse(text) : {}
    return reply
  }
  const post = (path: string, body?: Json) => ok({ method: "POST", path, body })
  const put = (path: string, body?: Json) => ok({ method: "PUT", path, body })

  await post(`${org}/projects`, { name: "Alpha", key: "AL" })
  await post(`${project}/members`, {
    email: `${dev}@example.test`,
    role: "developer"
  })

  return {
    app,
    tag,
    owner,
    dev,
    outsider,
    org,
    project,
    sql,
    ok,
    post,
    put,
    idOf,
    user,
    email: (id: string) => `${id}@example.test`,
    ticket: async (title = "Ticket", extra: Reply = {}) =>
      idOf(await post(`${project}/tickets`, { title, ...extra })),
    group: async (name = "Sprint", extra: Reply = {}) =>
      idOf(await post(`${project}/groups`, { name, kind: "sprint", ...extra })),
    doc: async (title = "Doc", parentId: string | null = null) =>
      idOf(
        await post(`${org}/docs`, {
          space: "project",
          projectSlug: "alpha",
          title,
          parentId,
          content: "Body"
        })
      ),
    addBrokenReference: async (ticketId: string) => {
      const file = `${app.files}/orgs/${tag}/projects/alpha/tickets/${ticketId}.md`
      await writeFile(
        file,
        `${(await readFile(file, "utf8")).trimEnd()} [AL-99](mention:ticket/AL-99)\n`
      )
      await sql(
        "insert into project_import_reference (project_id,ticket_id,kind,target) select id,$2,'ticket','AL-99' from project_index where organization_id=$1",
        [tag, ticketId]
      )
    },
    clear: async () => {
      await sql("delete from organization where id=$1", [tag])
      await sql(`delete from "user" where id like $1`, [`${tag}-%`])
      await rm(`${app.files}/orgs/${tag}`, { recursive: true, force: true })
    },
    secondProject: () => post(`${org}/projects`, { name: "Beta", key: "BE" }),
    storage: () =>
      put(`${org}/storage`, {
        endpoint: app.outbound.storageUrl,
        bucket: "bucket",
        region: "auto",
        accessKeyId: "key",
        secretAccessKey: "secret",
        keyPrefix: tag,
        forcePathStyle: true
      })
  }
}

export type World = Awaited<ReturnType<typeof createWorld>>
