import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunServices from "@effect/platform-bun/BunServices"
import { it } from "@effect/vitest"
import {
  ViewDefinition,
  NotFound,
  ProjectScope,
  ViewOrderKey
} from "@pp/shared"
import * as ConfigProvider from "effect/ConfigProvider"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import { generateKeyBetween } from "fractional-indexing"
import { expect } from "vitest"

import { databaseLayer, type Query } from "../../test/database"
import { projectScope } from "../access/testing"
import * as KeyedLock from "../locks/KeyedLock"
import * as Markdown from "../markdown/Markdown"
import * as Views from "./Views"

const makeInput = Schema.decodeUnknownSync(ViewDefinition)
const makeOrderKey = Schema.decodeSync(ViewOrderKey)

const backlogView = makeInput({
  name: "Client bugs",
  icon: "Bug",
  color: "#f16f7e",
  description: "Bugs reported by the client",
  settings: {
    opens: "backlog",
    layout: "list",
    grouping: "status",
    filter: { type: ["bug"], tags: ["client"] },
    sort: { key: "priority", dir: "desc" },
    q: "login"
  }
})

const sprintView = makeInput({
  name: "My sprint work",
  settings: {
    opens: "current-sprint",
    layout: "board",
    filter: { assignee: ["mine"] },
    sort: { key: "manual", dir: "asc" }
  }
})

const run = <A, E>(
  test: (
    queries: ReadonlyArray<Query>
  ) => Effect.Effect<
    A,
    E,
    | Views.Views
    | ProjectScope
    | Markdown.Markdown
    | FileSystem.FileSystem
    | Path.Path
  >
) => {
  const queries: Array<Query> = []
  const layer = Layer.unwrap(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const root = yield* fs.makeTempDirectoryScoped({
        prefix: "projectproject-views-"
      })
      return Views.layer.pipe(
        Layer.provideMerge(Markdown.layer),
        Layer.provideMerge(KeyedLock.layer),
        Layer.provideMerge(
          databaseLayer((query) =>
            Effect.sync(() => {
              queries.push(query)
              return []
            })
          )
        ),
        Layer.provideMerge(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({ PROJECTS_DIR: root })
          )
        )
      )
    })
  ).pipe(Layer.provideMerge(Layer.merge(BunServices.layer, BunCrypto.layer)))
  return test(queries).pipe(
    Effect.provideService(ProjectScope, projectScope("member", "pm")),
    Effect.provide(layer)
  )
}

it.effect("a backlog view and a current sprint view read back as saved", () =>
  run(() =>
    Effect.gen(function* () {
      const views = yield* Views.Views
      const backlog = yield* views.create(backlogView)
      const sprint = yield* views.create(sprintView)

      expect(yield* views.list()).toEqual([backlog, sprint])
      expect(backlog).toMatchObject({ key: "client-bugs", ...backlogView })
      expect(sprint).toMatchObject({ key: "my-sprint-work", ...sprintView })

      const markdown = yield* Markdown.Markdown
      const path = yield* Path.Path
      const file = yield* FileSystem.FileSystem.pipe(
        Effect.flatMap((fs) =>
          fs.readFileString(
            path.join(
              markdown.projectDir("acme", "website"),
              "views",
              "my-sprint-work.md"
            )
          )
        )
      )
      expect(file).toContain("opens: current-sprint")
    })
  )
)

it.effect("renaming a view keeps its key", () =>
  run(() =>
    Effect.gen(function* () {
      const views = yield* Views.Views
      const created = yield* views.create(backlogView)
      const renamed = yield* views.update(created.key, {
        name: "Customer bugs"
      })

      expect(renamed).toEqual({ ...created, name: "Customer bugs" })
      expect(yield* views.list()).toEqual([renamed])
    })
  )
)

it.effect("views with the same name get numbered keys", () =>
  run(() =>
    Effect.gen(function* () {
      const views = yield* Views.Views
      yield* views.create(backlogView)
      const second = yield* views.create(backlogView)

      expect(second.key).toBe("client-bugs-2")
    })
  )
)

it.effect("reordering moves a view before another", () =>
  run(() =>
    Effect.gen(function* () {
      const views = yield* Views.Views
      const first = yield* views.create(backlogView)
      const second = yield* views.create(sprintView)
      const moved = yield* views.reorder(second.key, {
        orderKey: makeOrderKey(generateKeyBetween(null, first.orderKey))
      })

      expect(yield* views.list()).toEqual([moved, first])
    })
  )
)

it.effect("removing a view deletes it, and a second remove is not found", () =>
  run(() =>
    Effect.gen(function* () {
      const views = yield* Views.Views
      const created = yield* views.create(backlogView)
      yield* views.remove(created.key)

      expect(yield* views.list()).toEqual([])
      expect(yield* Effect.flip(views.remove(created.key))).toBeInstanceOf(
        NotFound
      )
    })
  )
)

it.effect("every write tells the project its views changed", () =>
  run((queries) =>
    Effect.gen(function* () {
      const views = yield* Views.Views
      const created = yield* views.create(backlogView)
      yield* views.update(created.key, { name: "Renamed" })
      yield* views.reorder(created.key, { orderKey: created.orderKey })
      yield* views.remove(created.key)

      const notices = queries.filter(
        ({ sql, params }) =>
          sql.includes("notify_project_change") && params.includes("views")
      )
      expect(notices).toHaveLength(4)
    })
  )
)
