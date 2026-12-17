import { readdir, readFile, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { brotliCompressSync, constants, gzipSync } from "node:zlib"

const root = process.argv[2]
if (!root) throw new Error("Usage: bun docker/precompress.ts <dir>")
const compressible = /\.(js|css|html|svg|json|webmanifest)$/

for (const name of await readdir(root, { recursive: true })) {
  const file = path.join(root, name)
  if (!compressible.test(file) || (await stat(file)).size < 1024) continue
  const body = await readFile(file)
  await writeFile(`${file}.gz`, gzipSync(body, { level: 9 }))
  await writeFile(
    `${file}.br`,
    brotliCompressSync(body, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 11 }
    })
  )
}
