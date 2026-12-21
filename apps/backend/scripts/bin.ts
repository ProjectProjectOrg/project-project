// The entry point of the app image's `projectproject` executable: one
// compiled binary for the server and the commands operators run in the image.
const commands = new Map<string, () => Promise<unknown>>([
  ["serve", async () => (await import("../src/main")).serve()],
  ["migrate", () => import("@pp/db/migrate")],
  ["bootstrap-org", () => import("./bootstrap-org")],
  ["rebuild-ticket-index", () => import("./rebuild-ticket-index")]
])

const name = process.argv[2] ?? "serve"
const command = commands.get(name)

if (command === undefined) {
  console.error(
    `Unknown command "${name}". Commands: ${[...commands.keys()].join(", ")}`
  )
  process.exit(2)
}

await command()

export {}
