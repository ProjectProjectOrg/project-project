// The entry point of the app image's `projectproject` executable: one
// compiled binary for the server and the commands operators run in the image.
import process from "node:process"

const commands = new Map([
  ["serve", async () => (await import("../src/main")).serve()],
  [
    "migrate",
    async () => {
      await import("@pp/db/migrate")
    }
  ],
  [
    "bootstrap-org",
    async () => {
      await import("./bootstrap-org")
    }
  ],
  [
    "rebuild-ticket-index",
    async () => {
      await import("./rebuild-ticket-index")
    }
  ]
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
