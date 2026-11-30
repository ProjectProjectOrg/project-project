import { mkdir, rm } from "node:fs/promises"
import { hostname } from "node:os"
import path from "node:path"

import type { Subprocess } from "bun"
import * as Schema from "effect/Schema"

import { databaseName } from "./database"
import { seedContent, seedIdentity, fixturePath } from "./fixture"
import {
  exists,
  processIdentity,
  writeJson,
  type AgentRegistry,
  type Environment
} from "./registry"

export const Secrets = Schema.Struct({
  password: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  auth: Schema.String,
  encryption: Schema.String,
  origin: Schema.String
})
export type Secrets = typeof Secrets.Type
export const decodeSecrets = Schema.decodeUnknownSync(Secrets)

const gitHubStatePath = (environment: Environment) =>
  path.join(environment.worktree, ".agent.local", "github.json")

export function childEnvironment(
  environment: Environment,
  secrets: Secrets,
  port: string
) {
  const inherited = Object.fromEntries(
    [
      "PATH",
      "HOME",
      "TMPDIR",
      "SHELL",
      "USER",
      "LANG",
      "DOCKER_HOST",
      "DOCKER_CONTEXT"
    ].flatMap((key) => (process.env[key] ? [[key, process.env[key]]] : []))
  )
  const name = databaseName(environment)
  return {
    ...inherited,
    NODE_ENV: "development",
    DATABASE_URL: `postgres://${name}:${secrets.password}@127.0.0.1:${port}/${name}`,
    PROJECTS_DIR: path.join(environment.worktree, ".agent.local", "projects"),
    GITHUB_FAKE_STATE: gitHubStatePath(environment),
    BETTER_AUTH_URL: secrets.origin,
    BETTER_AUTH_SECRET: secrets.auth,
    USER_SECRET_ENCRYPTION_KEY: secrets.encryption,
    FEEDBACK_SENDING_ENABLED: "false",
    FEEDBACK_INTAKE_ENABLED: "false"
  }
}

export async function loginUrl(root: string, env: Record<string, string>) {
  const child = Bun.spawn(
    [process.execPath, "--no-env-file", "apps/backend/scripts/agent/login.ts"],
    { cwd: root, env, stdout: "pipe", stderr: "pipe" }
  )
  const [output, errors, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited
  ])
  if (code !== 0) throw new Error(`Login failed: ${errors}`)
  const url = output.match(/\[magic-link\].* url=(\S+)/)?.[1]
  if (!url) throw new Error("No magic link was generated")
  return url
}

export function portlessEnvironment(directory: string) {
  return {
    PORTLESS_STATE_DIR: path.join(directory, "portless"),
    PORTLESS_PORT: "1355",
    PORTLESS_HTTPS: "1",
    PORTLESS_UNPRIVILEGED: "1",
    PORTLESS_PREFIX: ""
  }
}

async function portless(
  registry: AgentRegistry,
  environment: Environment,
  env: Record<string, string>,
  args: string[]
) {
  const child = Bun.spawn(
    [
      "node",
      path.join(environment.worktree, "node_modules/portless/dist/cli.js"),
      ...args
    ],
    {
      cwd: environment.worktree,
      env: { ...env, ...portlessEnvironment(registry.directory) },
      stdout: "ignore",
      stderr: "pipe"
    }
  )
  const [errors, code] = await Promise.all([
    new Response(child.stderr).text(),
    child.exited
  ])
  if (code !== 0) throw new Error(`portless ${args[0]} failed: ${errors}`)
}

async function freePort() {
  const probe = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => new Response()
  })
  const port = probe.port!
  await probe.stop(true)
  return port
}

async function waitForServer(
  child: Subprocess<"ignore", "inherit", "inherit">,
  url: string,
  signal: AbortSignal
) {
  for (let attempt = 0; attempt < 180; attempt++) {
    if (signal.aborted) throw new Error("Agent startup stopped")
    if (child.exitCode !== null)
      throw new Error("Agent server exited during startup")
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) })
      if (response.ok) return
    } catch {}
    await Bun.sleep(500)
  }
  throw new Error("Agent server did not become ready")
}

export async function runServers(
  registry: AgentRegistry,
  environment: Environment,
  env: Record<string, string>,
  fresh: boolean,
  production: boolean,
  ready: () => Promise<void>
) {
  const resources = registry.resources(environment)
  const runningFile = path.join(resources, "running.json")
  if (await exists(runningFile))
    throw new Error(
      "A previous server owns this environment. Run dev:agent:clean or inspect running.json"
    )
  const identity = await processIdentity(process.pid)
  if (!identity) throw new Error("Cannot establish server process identity")
  const launcherIdentity = await processIdentity(process.ppid)
  if (!launcherIdentity)
    throw new Error("Cannot establish Portless process identity")
  const marker = {
    pid: process.pid,
    host: hostname(),
    identity,
    launcher: { pid: process.ppid, identity: launcherIdentity },
    children: [] as Array<{ pid: number; identity: string }>
  }
  await writeJson(runningFile, marker)
  // Recording each long-lived child lets a later start prove that a crashed
  // server left nothing behind before it clears the marker automatically.
  const track = async (child: Subprocess) => {
    const childIdentity = await processIdentity(child.pid)
    if (!childIdentity) return
    marker.children.push({ pid: child.pid, identity: childIdentity })
    await writeJson(runningFile, marker)
  }
  const stopper = path.join(resources, "stop")
  await rm(stopper, { force: true })
  const port = await freePort()
  const backend = Bun.spawn(
    [process.execPath, "--no-env-file", "--watch", "apps/backend/src/main.ts"],
    {
      cwd: environment.worktree,
      env: { ...env, PORT: String(port), HOST: "127.0.0.1" },
      stdout: "inherit",
      stderr: "inherit"
    }
  )
  await track(backend)
  let frontend: Subprocess<"ignore", "inherit", "inherit"> | undefined
  let gallery: Subprocess<"ignore", "inherit", "inherit"> | undefined
  const galleryName = `pp-${environment.id}-gallery.projectproject`
  let galleryAliased = false
  const shutdown = new AbortController()
  const stop = () => {
    shutdown.abort()
  }
  process.on("SIGINT", stop)
  process.on("SIGTERM", stop)
  process.on("SIGHUP", stop)
  try {
    const target = `http://127.0.0.1:${port}`
    await waitForServer(backend, `${target}/api/health`, shutdown.signal)
    if (fresh)
      await seedContent(
        target,
        await loginUrl(environment.worktree, env),
        gitHubStatePath(environment)
      )
    const frontendPort = process.env.PORT
    if (!frontendPort || !/^\d+$/.test(frontendPort))
      throw new Error(
        "Start through dev:agent so Portless assigns the frontend port"
      )
    const vite = path.join(
      environment.worktree,
      "node_modules/vite/bin/vite.js"
    )
    const frontendOptions = {
      cwd: path.join(environment.worktree, "apps/frontend"),
      env: {
        ...env,
        AGENT_API_TARGET: target,
        AGENT_PUBLIC_URL: env.BETTER_AUTH_URL
      },
      stdout: "inherit",
      stderr: "inherit"
    } as const
    if (production) {
      const build = Bun.spawn(["node", vite, "build"], {
        ...frontendOptions,
        env: { ...frontendOptions.env, NODE_ENV: "production" },
        signal: shutdown.signal
      })
      const built = (await build.exited) === 0
      if (shutdown.signal.aborted) return
      if (!built) throw new Error("The frontend production build failed")
    }
    frontend = Bun.spawn(
      [
        "node",
        vite,
        ...(production ? ["preview"] : []),
        "--host",
        "127.0.0.1",
        "--port",
        frontendPort,
        "--strictPort"
      ],
      frontendOptions
    )
    await track(frontend)
    const galleryPort = await freePort()
    gallery = Bun.spawn(
      [
        "node",
        path.join(environment.worktree, "node_modules/vite/bin/vite.js"),
        "--config",
        "gallery/vite.config.ts",
        "--host",
        "127.0.0.1",
        "--port",
        String(galleryPort)
      ],
      {
        cwd: path.join(environment.worktree, "packages/ui"),
        env,
        stdout: "inherit",
        stderr: "inherit"
      }
    )
    await track(gallery)
    await portless(registry, environment, env, [
      "alias",
      galleryName,
      String(galleryPort),
      "--force"
    ])
    galleryAliased = true
    await waitForServer(
      frontend,
      `http://127.0.0.1:${frontendPort}/`,
      shutdown.signal
    )
    await ready()
    const galleryUrl = new URL(env.BETTER_AUTH_URL)
    galleryUrl.hostname = `${galleryName}.localhost`
    process.stdout.write(
      `\nAgent app: ${env.BETTER_AUTH_URL}${fixturePath}\nLogin: ${await loginUrl(environment.worktree, env)}\nGallery: ${galleryUrl}\n\n`
    )
    while (!shutdown.signal.aborted && !(await exists(stopper))) {
      if (
        backend.exitCode !== null ||
        frontend.exitCode !== null ||
        gallery.exitCode !== null
      )
        throw new Error("An agent server exited")
      // Portless runs this process in its own group, so a force-killed
      // launcher would otherwise leave the servers running as orphans.
      if (process.ppid !== marker.launcher.pid) {
        process.stderr.write(
          "Portless launcher exited; stopping agent servers\n"
        )
        break
      }
      await Bun.sleep(250)
    }
  } finally {
    // T3 sends SIGTERM to the whole process group and SIGKILL five seconds
    // later, so shut everything down in parallel well within that window.
    // Signal handlers stay installed until the marker is gone so a second
    // signal cannot kill this process halfway through cleanup.
    const children = [gallery, frontend, backend].filter(
      (child) => child !== undefined
    )
    for (const child of children) child.kill("SIGTERM")
    const aliasRemoval = galleryAliased
      ? portless(registry, environment, env, [
          "alias",
          "--remove",
          galleryName
        ]).catch(() => {})
      : undefined
    await Promise.race([
      Promise.all([...children.map((child) => child.exited), aliasRemoval]),
      Bun.sleep(2500)
    ])
    for (const child of children)
      if (child.exitCode === null && child.signalCode === null)
        child.kill("SIGKILL")
    await Promise.all(children.map((child) => child.exited))
    await rm(runningFile, { force: true })
    await rm(stopper, { force: true })
    process.off("SIGINT", stop)
    process.off("SIGTERM", stop)
    process.off("SIGHUP", stop)
  }
}

export async function prepareFiles(environment: Environment) {
  const directory = path.join(environment.worktree, ".agent.local")
  if (await Bun.file(path.join(directory, "owner.json")).exists())
    throw new Error("Worktree storage already exists; refusing to overwrite it")
  await mkdir(path.join(directory, "projects"), {
    recursive: true,
    mode: 0o700
  })
  await writeJson(path.join(directory, "owner.json"), { id: environment.id })
}

export { seedIdentity }
