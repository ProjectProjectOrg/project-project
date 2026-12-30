import type { Tool } from "effect/ai"
import { Tool as ToolModule } from "effect/ai"
import * as Schema from "effect/Schema"
import * as SchemaAST from "effect/SchemaAST"

export type FieldKind =
  | "string"
  | "integer"
  | "number"
  | "boolean"
  | "strings"
  | "json"

export type Field = Readonly<{
  name: string
  kind: FieldKind
  required: boolean
  nullable: boolean
  choices: ReadonlyArray<string> | undefined
  description: string | undefined
}>

const ObjectSchema = Schema.Struct({
  properties: Schema.optional(Schema.Record(Schema.String, Schema.Json)),
  required: Schema.optional(Schema.Array(Schema.String))
})

const Typed = Schema.Struct({
  type: Schema.Literals(["string", "integer", "number", "boolean", "array"]),
  items: Schema.optional(Schema.Json)
})
const Alternatives = Schema.Struct({ anyOf: Schema.Array(Schema.Json) })
const Enumerated = Schema.Struct({ enum: Schema.Array(Schema.String) })
const Described = Schema.Struct({ description: Schema.String })
const NullType = Schema.Struct({ type: Schema.Literal("null") })
const Rejected = Schema.Struct({ not: Schema.Struct({}) })

const isTyped = Schema.is(Typed)
const isAlternatives = Schema.is(Alternatives)
const isDescribed = Schema.is(Described)
const isEnumerated = Schema.is(Enumerated)
const isNull = Schema.is(NullType)
const isRejected = Schema.is(Rejected)
const decodeObject = Schema.decodeUnknownSync(ObjectSchema)

const kindOf: (schema: Schema.Json | undefined) => FieldKind = (schema) => {
  if (isAlternatives(schema)) {
    const options = schema.anyOf.filter((option) => !isNull(option))
    const kinds = new Set(options.map(kindOf))
    const [only] = kinds
    if (kinds.size === 1 && only !== undefined) return only
    return kinds.size === 2 && kinds.has("strings") && kinds.has("json")
      ? "strings"
      : "json"
  }
  if (!isTyped(schema)) return "json"
  if (schema.type !== "array") return schema.type
  return kindOf(schema.items) === "string" ? "strings" : "json"
}

const choicesOf: (
  schema: Schema.Json | undefined
) => ReadonlyArray<string> | undefined = (schema) => {
  if (isAlternatives(schema)) {
    const options = schema.anyOf.filter((option) => !isNull(option))
    const choices = options.map(choicesOf)
    return choices.every((found) => found !== undefined)
      ? choices.flat()
      : undefined
  }
  if (isEnumerated(schema)) return schema.enum
  return isTyped(schema) && schema.type === "array"
    ? choicesOf(schema.items)
    : undefined
}

const descriptionOf: (schema: Schema.Json) => string | undefined = (schema) => {
  if (isDescribed(schema)) return schema.description
  if (!isAlternatives(schema)) return undefined
  return schema.anyOf
    .filter((option) => !isNull(option))
    .map(descriptionOf)
    .find((found) => found !== undefined)
}

const acceptsNull: (ast: SchemaAST.AST) => boolean = (ast) =>
  SchemaAST.isNull(ast) ||
  (SchemaAST.isUnion(ast) && ast.types.some(acceptsNull))

const clearableNames = (tool: Tool.Any) => {
  const ast = SchemaAST.toEncoded(tool.parametersSchema.ast)
  return new Set(
    SchemaAST.isObjects(ast)
      ? ast.propertySignatures
          .filter((property) => acceptsNull(property.type))
          .map((property) => String(property.name))
      : []
  )
}

export const fieldsOf = (tool: Tool.Any) => {
  const schema = decodeObject(ToolModule.getJsonSchema(tool))
  const required = new Set(schema.required ?? [])
  const clearable = clearableNames(tool)
  return Object.entries(schema.properties ?? {})
    .filter(([, property]) => !isRejected(property))
    .map(([name, property]) => ({
      name,
      kind: kindOf(property),
      required: required.has(name),
      nullable: clearable.has(name),
      choices: choicesOf(property),
      description: descriptionOf(property)
    }))
}

export const flagName = (field: string) =>
  field.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
