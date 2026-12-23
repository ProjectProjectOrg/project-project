import { tableOwners } from "./table-owners.js"

const sourcePattern =
  /(?:^|[/\\])(?:apps|packages)[/\\](backend|server-core|integration-[^/\\]+)[/\\]src[/\\](.+)$/
const testPattern = /(?:\.test|[tT]esting|OnPostgres)\.ts$/
const writes = new Set(["insert", "update", "delete"])

function modulePathOf(filename) {
  const match = sourcePattern.exec(filename)
  if (!match || testPattern.test(match[2])) return undefined
  const file = match[2].replaceAll("\\", "/")
  return match[1] === "server-core" ? file : `${match[1]}/${file}`
}

export const tableWrites = {
  meta: {
    type: "problem",
    docs: { description: "only a table's owner writes its rows" },
    schema: []
  },
  create(context) {
    const modulePath = modulePathOf(context.filename)
    if (modulePath === undefined) return {}
    const tables = new Map()
    const namespaces = new Set()

    const tableOf = (node) => {
      if (node?.type === "Identifier") return tables.get(node.name)
      return node?.type === "MemberExpression" &&
        !node.computed &&
        node.object.type === "Identifier" &&
        namespaces.has(node.object.name)
        ? node.property.name
        : undefined
    }

    return {
      ImportDeclaration(node) {
        if (node.source.value !== "@pp/db/schema") return
        for (const specifier of node.specifiers) {
          if (specifier.type === "ImportSpecifier") {
            tables.set(specifier.local.name, specifier.imported.name)
          } else {
            namespaces.add(specifier.local.name)
          }
        }
      },
      CallExpression(node) {
        if (
          node.callee.type !== "MemberExpression" ||
          !writes.has(node.callee.property.name)
        ) {
          return
        }
        const table = tableOf(node.arguments[0])
        if (table === undefined) return
        const allowed = Object.hasOwn(tableOwners, table)
          ? tableOwners[table]
          : []
        if (allowed.some((entry) => modulePath.startsWith(entry))) return
        context.report({
          node: node.arguments[0],
          message:
            allowed.length === 0
              ? `\`${table}\` has no owner yet: add it to tools/oxlint/table-owners.js.`
              : `Only ${allowed.join(", ")} may write \`${table}\`: call a function there instead.`
        })
      }
    }
  }
}
