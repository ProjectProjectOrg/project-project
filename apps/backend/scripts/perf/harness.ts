import { readFile } from "node:fs/promises"
import path from "node:path"

import { authInstanceEnv, createSessionCookie } from "./auth-helper"

export type PerfManifest = Readonly<{
  orgSlug: string
  secondaryOrgSlug: string
  users: Readonly<{
    pm: Readonly<{ id: string; email: string }>
    dev: Readonly<{ id: string; email: string }>
  }>
  searchTerms: ReadonlyArray<string>
  projects: ReadonlyArray<
    Readonly<{
      slug: string
      key: string
      ticketIds: ReadonlyArray<string>
      commentedTicketIds: ReadonlyArray<string>
      sprintIds: ReadonlyArray<string>
      activeSprintId: string | null
      epicIds: ReadonlyArray<string>
      devAccessible: boolean
    }>
  >
  databaseUrl: string
  projectsDir: string
}>

export type PerfServerHandle = Readonly<{
  baseUrl: string
  port: number
  manifest: PerfManifest
  cookies: Readonly<{
    pm: string
    dev: string
  }>
  stop: () => Promise<void>
}>

const freePort = async () => {
  const probe = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => new Response()
  })
  const port = probe.port!
  await probe.stop(true)
  return port
}

export const loadManifest = async (root: string) => {
  const manifestPath =
    process.env.PERF_MANIFEST_PATH ??
    path.join(root, ".agent.local", "perf", "manifest.json")
  const raw = await readFile(manifestPath, "utf8")
  return JSON.parse(raw) as PerfManifest
}

const waitForHealth = async (baseUrl: string, child: Bun.Subprocess) => {
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) {
      throw new Error(
        `Backend exited during startup with code ${child.exitCode}`
      )
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`, {
        signal: AbortSignal.timeout(1000)
      })
      if (res.ok) return
    } catch {}
    await Bun.sleep(250)
  }
  throw new Error("Backend did not become healthy in time")
}

export const startPerfServer = async (
  options?: Readonly<{
    root?: string
    port?: number
    extraEnv?: Readonly<Record<string, string>>
    quiet?: boolean
  }>
) => {
  const root = options?.root ?? path.resolve(import.meta.dir, "../../../..")
  const manifest = await loadManifest(root)
  const port = options?.port ?? (await freePort())
  const baseUrl = `http://127.0.0.1:${port}`
  const env = {
    ...authInstanceEnv(manifest, baseUrl, port),
    ...options?.extraEnv
  }

  const child = Bun.spawn(
    [process.execPath, "--no-env-file", "apps/backend/src/main.ts"],
    {
      cwd: root,
      env,
      stdout: "pipe",
      stderr: "pipe"
    }
  )

  try {
    await waitForHealth(baseUrl, child)
    const pm = await createSessionCookie(baseUrl, manifest.users.pm.email, env)
    const dev = await createSessionCookie(
      baseUrl,
      manifest.users.dev.email,
      env
    )

    const stop = async () => {
      if (child.exitCode === null) {
        child.kill("SIGTERM")
        await Promise.race([child.exited, Bun.sleep(5000)])
        if (child.exitCode === null) {
          child.kill("SIGKILL")
          await child.exited
        }
      }
    }

    return {
      baseUrl,
      port,
      manifest,
      cookies: { pm, dev },
      stop
    } satisfies PerfServerHandle
  } catch (error) {
    if (child.exitCode === null) child.kill("SIGKILL")
    const [out, err] = await Promise.all([
      new Response(child.stdout).text().catch(() => ""),
      new Response(child.stderr).text().catch(() => "")
    ])
    throw new Error(
      `${error instanceof Error ? error.message : String(error)}\n--- stdout ---\n${out.slice(-2000)}\n--- stderr ---\n${err.slice(-2000)}`,
      { cause: error }
    )
  }
}
