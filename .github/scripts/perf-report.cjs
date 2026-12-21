const fs = require("node:fs")
const path = require("node:path")

const COMMENT_MARKER = "<!-- pp-perf-report -->"
const ARTIFACT_NAME = "perf-results"
const RESULT_FILE = "result-ci.json"
const MAX_RESULT_BYTES = 256 * 1024
const MAX_LISTED_FAILURES = 20
const MAX_FAILURE_CHARS = 300

const fail = (message) => {
  throw new Error(`Invalid perf result: ${message}`)
}

const finite = (value, label) => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    fail(`${label} must be a non-negative number`)
  }
  return value
}

// The result comes from a PR's own CI run, so only well-formed values reach
// the comment.
const validateResult = (value) => {
  if (value === null || typeof value !== "object") fail("not an object")
  if (!Array.isArray(value.endpoints)) fail("endpoints must be a list")
  const endpoints = value.endpoints.map((row, i) => {
    if (typeof row?.name !== "string" || !/^[A-Za-z_]{1,64}$/.test(row.name)) {
      fail(`endpoints[${i}].name is not an endpoint name`)
    }
    return {
      name: row.name,
      count: finite(row.count, `${row.name}.count`),
      p50: finite(row.p50, `${row.name}.p50`),
      p95: finite(row.p95, `${row.name}.p95`),
      p99: finite(row.p99, `${row.name}.p99`),
      errorRate: finite(row.errorRate, `${row.name}.errorRate`),
      p99LimitMs:
        row.p99LimitMs === null
          ? null
          : finite(row.p99LimitMs, `${row.name}.p99LimitMs`)
    }
  })
  let contract = null
  if (value.contract !== null) {
    const { total, failures } = value.contract ?? {}
    if (
      !Array.isArray(failures) ||
      failures.some((f) => typeof f !== "string")
    ) {
      fail("contract.failures must be a list of strings")
    }
    contract = { total: finite(total, "contract.total"), failures }
  }
  return { endpoints, contract }
}

const readResult = (directory) => {
  if (!directory) return null
  const file = path.join(directory, RESULT_FILE)
  if (!fs.existsSync(file)) return null
  if (fs.statSync(file).size > MAX_RESULT_BYTES) fail("file is too large")
  return validateResult(JSON.parse(fs.readFileSync(file, "utf8")))
}

const ms = (value) => value.toFixed(2)

const overLimit = (row) => row.p99LimitMs !== null && row.p99 > row.p99LimitMs

const rowFailed = (row) => overLimit(row) || row.errorRate > 0

const passed = (result) =>
  !result.endpoints.some(rowFailed) &&
  (result.contract === null || result.contract.failures.length === 0)

const formatChange = (current, before) => {
  if (before === undefined) return "–"
  const delta = current - before
  const percent = before === 0 ? 0 : Math.round((delta / before) * 100)
  const sign = delta > 0 ? "+" : delta < 0 ? "−" : "±"
  return `${sign}${ms(Math.abs(delta))} (${sign}${Math.abs(percent)}%)`
}

const shortSha = (sha) => sha.slice(0, 7)

const renderContract = (contract) => {
  if (contract === null) return []
  if (contract.failures.length === 0) {
    return [
      `**Contract lock under load:** ✅ all ${contract.total} cases match the recorded responses.`
    ]
  }
  const listed = contract.failures
    .slice(0, MAX_LISTED_FAILURES)
    .map((failure) =>
      failure
        .replaceAll("`", "'")
        .slice(0, MAX_FAILURE_CHARS)
        .replaceAll("\n", " ")
    )
  const more = contract.failures.length - listed.length
  return [
    `**Contract lock under load:** ❌ ${contract.failures.length} of ${contract.total} cases no longer match the recorded responses.`,
    "",
    "<details><summary>Differences</summary>",
    "",
    "```",
    ...listed,
    ...(more > 0 ? [`… and ${more} more`] : []),
    "```",
    "",
    "</details>"
  ]
}

const render = ({ current, baseline, run, baselineRun }) => {
  const before = new Map(
    (baseline?.endpoints ?? []).map((row) => [row.name, row.p99])
  )
  const ok = passed(current)
  const rows = current.endpoints.map((row) => {
    const p99 = overLimit(row) ? `**${ms(row.p99)}**` : ms(row.p99)
    const limit = row.p99LimitMs === null ? "–" : ms(row.p99LimitMs)
    const errors = `${(row.errorRate * 100).toFixed(2)}%`
    return `| ${rowFailed(row) ? "❌" : "✅"} | \`${row.name}\` | ${ms(row.p50)} | ${p99} | ${formatChange(row.p99, before.get(row.name))} | ${limit} | ${errors} |`
  })
  const footer = [
    run ? `[This run](${run.url}) on \`${shortSha(run.sha)}\`` : null,
    baselineRun
      ? `compared with \`main\` at \`${shortSha(baselineRun.sha)}\` ([run](${baselineRun.url}))`
      : baseline === undefined && run
        ? "no `main` baseline yet"
        : null
  ].filter(Boolean)
  return [
    COMMENT_MARKER,
    `## API latency ${ok ? "✅" : "❌"}`,
    "",
    ok
      ? "Every endpoint is within its p99 limit under load, with no errors."
      : "This change breaks the latency budget or the API contract. The job fails until it's fixed.",
    "",
    "| | Endpoint | p50 ms | p99 ms | p99 vs `main` | p99 limit ms | Errors |",
    "|---|---|---:|---:|---:|---:|---:|",
    ...rows,
    "",
    ...(baseline === undefined
      ? []
      : [
          "p99 swings by up to about a third between runs of the same code on shared runners, so read the `main` column as a hint. The limit is what fails the job.",
          ""
        ]),
    ...renderContract(current.contract),
    ...(footer.length > 0 ? ["", `<sub>${footer.join(", ")}.</sub>`] : []),
    ""
  ].join("\n")
}

const runUrl = (context, runId) =>
  `https://github.com/${context.repo.owner}/${context.repo.repo}/actions/runs/${runId}`

const hasResultArtifact = async (github, context, runId) => {
  const artifacts = await github.paginate(
    github.rest.actions.listWorkflowRunArtifacts,
    { ...context.repo, run_id: runId, per_page: 100 }
  )
  return artifacts.some(
    (artifact) => artifact.name === ARTIFACT_NAME && !artifact.expired
  )
}

const findPullNumber = async (github, context, source) => {
  const listed = source.pull_requests?.[0]?.number
  if (listed) return listed
  const associated = await github.paginate(
    github.rest.repos.listPullRequestsAssociatedWithCommit,
    { ...context.repo, commit_sha: source.head_sha, per_page: 100 }
  )
  const open = associated.filter(
    (pull) =>
      pull.state === "open" &&
      pull.head.sha === source.head_sha &&
      pull.head.ref === source.head_branch
  )
  return open.length === 1 ? open[0].number : null
}

const resolve = async ({ github, context, core }) => {
  const source = context.payload.workflow_run
  const skip = (reason) => {
    core.info(reason)
    core.setOutput("publish", "false")
  }
  if (source.event !== "pull_request") return skip("Not a pull request run.")
  if (source.conclusion === "cancelled" || source.conclusion === "skipped") {
    return skip(`Run was ${source.conclusion}; nothing to report.`)
  }
  const pullNumber = await findPullNumber(github, context, source)
  if (!pullNumber) return skip("No single open pull request for this run.")
  const { data: pull } = await github.rest.pulls.get({
    ...context.repo,
    pull_number: pullNumber
  })
  if (pull.head.sha !== source.head_sha) {
    return skip(
      `Stale run for ${source.head_sha}; PR head is ${pull.head.sha}.`
    )
  }

  const { data } = await github.rest.actions.listWorkflowRuns({
    ...context.repo,
    workflow_id: source.workflow_id,
    branch: pull.base.ref,
    event: "push",
    status: "success",
    per_page: 20
  })
  const ordered = [
    ...data.workflow_runs.filter((run) => run.head_sha === pull.base.sha),
    ...data.workflow_runs.filter((run) => run.head_sha !== pull.base.sha)
  ]
  let baselineRun
  for (const run of ordered) {
    if (await hasResultArtifact(github, context, run.id)) {
      baselineRun = run
      break
    }
  }

  core.setOutput("publish", "true")
  core.setOutput("pull_number", String(pullNumber))
  core.setOutput("pr_sha", source.head_sha)
  core.setOutput("pr_run_id", String(source.id))
  core.setOutput(
    "pr_artifact",
    String(await hasResultArtifact(github, context, source.id))
  )
  core.setOutput("baseline_run_id", baselineRun ? String(baselineRun.id) : "")
  core.setOutput("baseline_sha", baselineRun?.head_sha ?? "")
}

const upsertComment = async (github, context, pullNumber, body) => {
  const comments = await github.paginate(github.rest.issues.listComments, {
    ...context.repo,
    issue_number: pullNumber,
    per_page: 100
  })
  const existing = comments.find(
    (comment) =>
      comment.user?.login === "github-actions[bot]" &&
      comment.body?.includes(COMMENT_MARKER)
  )
  if (existing) {
    await github.rest.issues.updateComment({
      ...context.repo,
      comment_id: existing.id,
      body
    })
  } else {
    await github.rest.issues.createComment({
      ...context.repo,
      issue_number: pullNumber,
      body
    })
  }
}

const publish = async ({ github, context, core }) => {
  const pullNumber = Number(process.env.PR_NUMBER)
  if (!Number.isSafeInteger(pullNumber) || pullNumber <= 0) {
    throw new Error("PR_NUMBER is invalid")
  }
  const run = {
    sha: process.env.PR_SHA,
    url: runUrl(context, process.env.PR_RUN_ID)
  }
  // Re-check just before writing: a newer push may have landed meanwhile.
  const { data: pull } = await github.rest.pulls.get({
    ...context.repo,
    pull_number: pullNumber
  })
  if (pull.head.sha !== run.sha) {
    core.info(`Stale result for ${run.sha}; PR head is ${pull.head.sha}.`)
    return
  }
  const current = readResult(process.env.PR_RESULT_DIR)
  const body = current
    ? render({
        current,
        baseline: readResult(process.env.BASELINE_RESULT_DIR) ?? undefined,
        run,
        baselineRun: process.env.BASELINE_RUN_ID
          ? {
              sha: process.env.BASELINE_SHA,
              url: runUrl(context, process.env.BASELINE_RUN_ID)
            }
          : undefined
      })
    : [
        COMMENT_MARKER,
        "## API latency ⚠️",
        "",
        `[The perf run](${run.url}) on \`${shortSha(run.sha)}\` finished without a result. Check its log.`,
        ""
      ].join("\n")
  await upsertComment(github, context, pullNumber, body)
}

if (require.main === module) {
  const current = readResult(process.argv[2])
  if (current) process.stdout.write(render({ current }))
}

module.exports = { COMMENT_MARKER, validateResult, render, resolve, publish }
