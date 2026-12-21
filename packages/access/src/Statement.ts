import * as Arr from "effect/Array"
import * as Record from "effect/Record"
import * as Schema from "effect/Schema"
import * as Struct from "effect/Struct"

export type Resources = Readonly<
  Record<string, Schema.Literals<ReadonlyArray<string>>>
>

const grantsSchema = <S extends Resources>(resources: S) =>
  Schema.Record(Schema.String, Schema.Array(Schema.String))
    .check(Schema.isPropertyNames(Schema.Literals(Record.keys(resources))))
    .pipe(
      Schema.decodeTo(
        Schema.Struct(
          Struct.map(Struct.map(resources, Schema.Array), Schema.optionalKey)
        )
      )
    )

export type GrantsSchema<S extends Resources> = ReturnType<
  typeof grantsSchema<S>
>

export type Grants<S extends Resources> = GrantsSchema<S>["Type"]

export type Connector = "AND" | "OR"

export type Role<S extends Resources> = Readonly<{
  grants: Grants<S>
  can: (request: Grants<S>, connector?: Connector) => boolean
}>

export type Statement<S extends Resources> = Readonly<{
  resources: S
  schema: GrantsSchema<S>
  all: Grants<S>
  merge: (...grants: ReadonlyArray<Grants<S>>) => Grants<S>
  role: (grants: Grants<S>) => Role<S>
}>

type AnyGrants = Readonly<Record<string, ReadonlyArray<string> | undefined>>

const permissions = (grants: AnyGrants) =>
  Arr.flatMap(Record.toEntries(grants), ([resource, actions = []]) =>
    Arr.map(actions, (action) => ({ resource, action }))
  )

const union = (grants: ReadonlyArray<AnyGrants>) =>
  Record.map(
    Arr.groupBy(
      Arr.flatMap(grants, permissions),
      (permission) => permission.resource
    ),
    (group) => Arr.dedupe(Arr.map(group, (permission) => permission.action))
  )

const permissionKey = ({
  resource,
  action
}: ReturnType<typeof permissions>[number]) => `${resource}\u0000${action}`

const makeRole = <S extends Resources>(grants: Grants<S>) => {
  const granted = new Set(Arr.map(permissions(grants), permissionKey))
  const isGranted = (permission: ReturnType<typeof permissions>[number]) =>
    granted.has(permissionKey(permission))
  return {
    grants,
    can: (request, connector = "AND") => {
      const requested = permissions(request)
      return (
        Arr.isReadonlyArrayNonEmpty(requested) &&
        (connector === "OR"
          ? Arr.some(requested, isGranted)
          : Arr.every(requested, isGranted))
      )
    }
  } satisfies Role<S>
}

export const make = <S extends Resources>(resources: S) => {
  const schema = grantsSchema(resources)
  const decodeGrants = Schema.decodeSync(schema)
  return {
    resources,
    schema,
    all: decodeGrants(Record.map(resources, (actions) => actions.literals)),
    merge: (...grants) => decodeGrants(union(grants)),
    role: makeRole<S>
  } satisfies Statement<S>
}
