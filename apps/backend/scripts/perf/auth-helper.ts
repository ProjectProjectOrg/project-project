import path from "node:path"

import type { PerfManifest } from "./harness"

const FIXED_AUTH_SECRET =
  "perf-benchmark-deterministic-auth-secret-32-bytes-minimum"
const FIXED_ENCRYPTION_KEY = Buffer.from(
  "0123456789abcdef0123456789abcdef",
  "utf8"
).toString("base64")

export const authInstanceEnv = (
  manifest: PerfManifest,
  baseUrl: string,
  port: number
) => ({
  PATH: process.env.PATH ?? "",
  HOME: process.env.HOME ?? "",
  NODE_ENV: "production",
  HOST: "127.0.0.1",
  PORT: String(port),
  DATABASE_URL: manifest.databaseUrl,
  PROJECTS_DIR: manifest.projectsDir,
  BETTER_AUTH_URL: baseUrl,
  BETTER_AUTH_SECRET: FIXED_AUTH_SECRET,
  USER_SECRET_ENCRYPTION_KEY: FIXED_ENCRYPTION_KEY,
  FEEDBACK_SENDING_ENABLED: "false",
  FEEDBACK_INTAKE_ENABLED: "false",
  INSTANCE_ADMINS: manifest.users.pm.email,
  APP_VERSION: "perf-bench"
})

const parseCookiePairs = (setCookies: ReadonlyArray<string>) => {
  const jar = new Map<string, string>()
  for (const header of setCookies) {
    const first = header.split(";")[0]?.trim()
    if (!first) continue
    const eqIdx = first.indexOf("=")
    if (eqIdx <= 0) continue
    const name = first.slice(0, eqIdx)
    const value = first.slice(eqIdx + 1)
    if (value === "") {
      jar.delete(name)
    } else {
      jar.set(name, value)
    }
  }
  return jar
}

const formatCookieHeader = (jar: ReadonlyMap<string, string>) =>
  [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ")

export const createSessionCookie = async (
  baseUrl: string,
  email: string,
  env: Record<string, string>
) => {
  const root = path.resolve(import.meta.dir, "../../../..")
  const script = [
    'import * as Effect from "effect/Effect";',
    'import { AuthInstance, AuthInstanceLive } from "./apps/backend/src/auth/config";',
    `const program = Effect.gen(function* () {`,
    `  const { auth } = yield* AuthInstance;`,
    `  yield* Effect.promise(() => auth.api.signInMagicLink({ body: { email: ${JSON.stringify(email)}, callbackURL: "/" }, headers: new Headers() }));`,
    `}).pipe(Effect.provide(AuthInstanceLive), Effect.scoped);`,
    `await Effect.runPromise(program);`
  ].join("\n")

  const child = Bun.spawn([process.execPath, "--no-env-file", "-e", script], {
    cwd: root,
    env,
    stdout: "pipe",
    stderr: "pipe"
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited
  ])
  if (code !== 0) {
    throw new Error(`Failed to generate magic link for ${email}: ${stderr}`)
  }
  const match = stdout.match(/\[magic-link\].* url=(\S+)/)
  if (!match?.[1]) {
    throw new Error(`No magic link found for ${email} in stdout: ${stdout}`)
  }

  const verifyRes = await fetch(match[1], { redirect: "manual" })
  const jar = parseCookiePairs(verifyRes.headers.getSetCookie())
  if (jar.size === 0) {
    throw new Error(
      `Magic link verification returned no cookies for ${email} (status ${verifyRes.status})`
    )
  }

  const warmRes = await fetch(`${baseUrl}/api/me`, {
    headers: { cookie: formatCookieHeader(jar) }
  })
  if (!warmRes.ok) {
    throw new Error(
      `Session warmup /api/me failed for ${email}: ${warmRes.status}`
    )
  }
  for (const [k, v] of parseCookiePairs(warmRes.headers.getSetCookie())) {
    jar.set(k, v)
  }
  return formatCookieHeader(jar)
}
