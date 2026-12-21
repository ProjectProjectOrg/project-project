import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"

import { runContractLock } from "./contract-lock"
import { startPerfServer } from "./harness"

const ENDPOINTS = [
  "me",
  "pins_list",
  "inbox_list",
  "tickets_mine",
  "tickets_recent",
  "projects_get",
  "tickets_sections",
  "tickets_sprint_sections",
  "tickets_text_search",
  "tickets_get",
  "tickets_content",
  "tickets_activity"
] as const

export type MetricRow = Readonly<{
  name: string
  count: number
  p50: number
  p95: number
  p99: number
  errorRate: number
}>

type K6TrendMetric = Readonly<{
  med?: number
  "p(95)"?: number
  "p(99)"?: number
  count?: number
}>

type K6RateMetric = Readonly<{
  value?: number
}>

type K6Summary = Readonly<{
  metrics: Readonly<Record<string, K6TrendMetric & K6RateMetric>>
}>

const parseSummary = (summary: K6Summary) => {
  const rows: Array<MetricRow> = []
  for (const name of ENDPOINTS) {
    const dur = summary.metrics[`ep_${name}_duration`]
    const err = summary.metrics[`ep_${name}_errors`]
    if (dur) {
      rows.push({
        name,
        count: dur.count ?? 0,
        p50: dur.med ?? 0,
        p95: dur["p(95)"] ?? 0,
        p99: dur["p(99)"] ?? 0,
        errorRate: err?.value ?? 0
      })
    }
  }
  const combDur = summary.metrics["combined_duration"]
  const combErr = summary.metrics["combined_errors"]
  if (combDur) {
    rows.push({
      name: "ALL_COMBINED",
      count: combDur.count ?? 0,
      p50: combDur.med ?? 0,
      p95: combDur["p(95)"] ?? 0,
      p99: combDur["p(99)"] ?? 0,
      errorRate: combErr?.value ?? 0
    })
  }
  return rows
}

const formatTable = (rows: ReadonlyArray<MetricRow>) => {
  const header = `${"Endpoint".padEnd(26)} ${"Count".padStart(7)} ${"p50 ms".padStart(9)} ${"p95 ms".padStart(9)} ${"p99 ms".padStart(9)} ${"Errors".padStart(8)}`
  const sep = "-".repeat(header.length)
  const lines = rows.map(
    (r) =>
      `${r.name.padEnd(26)} ${String(r.count).padStart(7)} ${r.p50.toFixed(2).padStart(9)} ${r.p95.toFixed(2).padStart(9)} ${r.p99.toFixed(2).padStart(9)} ${(r.errorRate * 100).toFixed(2).padStart(7)}%`
  )
  return [header, sep, ...lines].join("\n")
}

const hasLocalK6 = () => Bun.which("k6") !== null

export const runK6LoadTest = async (
  options: Readonly<{
    root: string
    outPath: string
    mode?: string
    durationIsolated?: string
    durationCombined?: string
    rateScale?: string
    verifyContractUnderLoad?: boolean
  }>
) => {
  const server = await startPerfServer({ root: options.root, quiet: true })
  const snapshotPath = path.join(
    options.root,
    "apps/backend/scripts/perf/contract-snapshot.json"
  )
  const manifestPath =
    process.env.PERF_MANIFEST_PATH ??
    path.join(options.root, ".agent.local", "perf", "manifest.json")

  await mkdir(path.dirname(options.outPath), { recursive: true })

  try {
    const scriptPath = path.join(
      options.root,
      "apps/backend/scripts/perf/load-test.js"
    )
    const uid = process.getuid?.()
    const gid = process.getgid?.()
    const userArgs =
      uid !== undefined && gid !== undefined ? ["-u", `${uid}:${gid}`] : []

    const runK6 = (
      k6Mode: string,
      outFile: string,
      durationCombined: string
    ) => {
      const k6Env = {
        BASE_URL: server.baseUrl,
        COOKIE_PM: server.cookies.pm,
        COOKIE_DEV: server.cookies.dev,
        MANIFEST_PATH: manifestPath,
        MODE: k6Mode,
        DURATION_ISOLATED: options.durationIsolated ?? "6s",
        DURATION_COMBINED: durationCombined,
        RATE_SCALE: options.rateScale ?? "1"
      }
      const cmd = hasLocalK6()
        ? ["k6", "run", "--quiet", "--summary-export", outFile, scriptPath]
        : [
            "docker",
            "run",
            "--rm",
            "--network=host",
            ...userArgs,
            "-v",
            `${options.root}:${options.root}`,
            "-v",
            `${path.dirname(outFile)}:${path.dirname(outFile)}`,
            ...Object.entries(k6Env).flatMap(([k, v]) => ["-e", `${k}=${v}`]),
            "grafana/k6:latest",
            "run",
            "--quiet",
            "--summary-export",
            outFile,
            scriptPath
          ]
      return Bun.spawn(cmd, {
        cwd: options.root,
        env: hasLocalK6() ? { ...process.env, ...k6Env } : process.env,
        stdout: "pipe",
        stderr: "pipe"
      })
    }

    const proc = runK6(
      options.mode ?? "all",
      options.outPath,
      options.durationCombined ?? "15s"
    )
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited
    ])
    if (code !== 0) {
      throw new Error(`k6 exited with code ${code}\n${stdout}\n${stderr}`)
    }

    let contractFailures: ReadonlyArray<string> = []
    if (options.verifyContractUnderLoad) {
      const loadOut = `${options.outPath}.contract-load.json`
      const loadProc = runK6("combined", loadOut, "12s")
      await Bun.sleep(2000)
      const check = await runContractLock({
        mode: "verify",
        baseUrl: server.baseUrl,
        cookies: server.cookies,
        manifest: server.manifest,
        snapshotPath
      })
      contractFailures = check.failures
      await loadProc.exited
    }

    const summary = JSON.parse(
      await readFile(options.outPath, "utf8")
    ) as K6Summary
    const rows = parseSummary(summary)
    return { rows, contractFailures }
  } finally {
    await server.stop()
  }
}

type EndpointThreshold = Readonly<{
  p99Ms: number
  noiseFloorMs: number
}>

type ThresholdConfig = Readonly<{
  endpoints: Readonly<Record<string, EndpointThreshold>>
}>

const checkThresholds = async (
  rows: ReadonlyArray<MetricRow>,
  thresholdPath: string,
  scale: number
) => {
  const config = JSON.parse(
    await readFile(thresholdPath, "utf8")
  ) as ThresholdConfig
  const failures: Array<string> = []
  for (const row of rows) {
    const budget = config.endpoints[row.name]
    if (!budget) continue
    const maxP99 = (budget.p99Ms + budget.noiseFloorMs) * scale
    if (row.p99 > maxP99) {
      failures.push(
        `${row.name}: p99 ${row.p99.toFixed(2)}ms exceeded budget ${maxP99.toFixed(2)}ms (baseline ${budget.p99Ms.toFixed(2)}ms + noise ${budget.noiseFloorMs.toFixed(2)}ms, scale ${scale})`
      )
    }
  }
  return failures
}

if (import.meta.main) {
  const root = path.resolve(import.meta.dir, "../../../..")
  const label = process.argv[2] ?? "run"
  const outDir = path.join(root, ".benchmark-results")
  const outPath = path.join(outDir, `k6-${label}.json`)
  const verifyUnderLoad = process.argv.includes("--verify-contract")
  const enforceThresholds = process.argv.includes("--check-thresholds")
  const thresholdPath =
    process.env.PERF_THRESHOLDS_PATH ??
    path.join(root, "apps/backend/scripts/perf/thresholds.json")
  const thresholdScale = Number(process.env.PERF_THRESHOLD_SCALE ?? "1")
  const { rows, contractFailures } = await runK6LoadTest({
    root,
    outPath,
    mode: process.env.PERF_MODE ?? "all",
    durationIsolated: process.env.PERF_DURATION_ISOLATED ?? "6s",
    durationCombined: process.env.PERF_DURATION_COMBINED ?? "15s",
    rateScale: process.env.PERF_RATE_SCALE ?? "1",
    verifyContractUnderLoad: verifyUnderLoad
  })
  await writeFile(
    path.join(outDir, `rows-${label}.json`),
    JSON.stringify(rows, null, 2) + "\n",
    "utf8"
  )
  process.stdout.write(
    `\n=== Load test: ${label} ===\n${formatTable(rows)}\n\n`
  )
  let failed = false
  if (verifyUnderLoad) {
    if (contractFailures.length > 0) {
      process.stderr.write(
        `Contract lock under load FAILED:\n${contractFailures.join("\n")}\n`
      )
      failed = true
    } else {
      process.stdout.write("Contract lock under load PASSED\n")
    }
  }
  const anyErrors = rows.some((r) => r.errorRate > 0)
  if (anyErrors) {
    process.stderr.write("Load test had non-zero errors!\n")
    failed = true
  }
  if (enforceThresholds) {
    const regressions = await checkThresholds(
      rows,
      thresholdPath,
      thresholdScale
    )
    if (regressions.length > 0) {
      process.stderr.write(
        `p99 regression check FAILED:\n${regressions.join("\n")}\n`
      )
      failed = true
    } else {
      process.stdout.write("p99 regression check PASSED\n")
    }
  }
  if (failed) {
    process.exit(1)
  }
}
