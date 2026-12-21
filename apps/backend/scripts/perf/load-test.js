import { check } from "k6"
import exec from "k6/execution"
import http from "k6/http"
import { Trend, Rate } from "k6/metrics"

const BASE_URL = __ENV.BASE_URL
const COOKIE_PM = __ENV.COOKIE_PM
const COOKIE_DEV = __ENV.COOKIE_DEV
const MANIFEST = JSON.parse(open(__ENV.MANIFEST_PATH))
const DURATION_ISOLATED = __ENV.DURATION_ISOLATED || "6s"
const DURATION_COMBINED = __ENV.DURATION_COMBINED || "15s"
const RATE_SCALE = Number(__ENV.RATE_SCALE || "1")

const core = MANIFEST.projects.find((p) => p.slug === "core")
const web = MANIFEST.projects.find((p) => p.slug === "web")
const mobile = MANIFEST.projects.find((p) => p.slug === "mobile")
const searchTerms = MANIFEST.searchTerms

const SORT_UPDATED = encodeURIComponent(
  JSON.stringify({ key: "updated", dir: "desc" })
)
const SORT_PRIORITY = encodeURIComponent(
  JSON.stringify({ key: "priority", dir: "desc" })
)
const SORT_CREATED = encodeURIComponent(
  JSON.stringify({ key: "created", dir: "desc" })
)
const SORT_TITLE = encodeURIComponent(
  JSON.stringify({ key: "title", dir: "asc" })
)

const pmHeaders = { cookie: COOKIE_PM }
const devHeaders = { cookie: COOKIE_DEV }
const pmJsonHeaders = { cookie: COOKIE_PM, "content-type": "application/json" }
const devJsonHeaders = {
  cookie: COOKIE_DEV,
  "content-type": "application/json"
}

const pickUser = (iter) => (iter % 2 === 0 ? pmHeaders : devHeaders)
const pickJsonUser = (iter) => (iter % 2 === 0 ? pmJsonHeaders : devJsonHeaders)

const sectionQueries = [
  "/api/orgs/acme/projects/core/tickets/sections",
  `/api/orgs/acme/projects/core/tickets/sections?sort=${SORT_UPDATED}`,
  `/api/orgs/acme/projects/core/tickets/sections?priority=high&sort=${SORT_PRIORITY}`,
  "/api/orgs/acme/projects/core/tickets/sections?priority=med",
  "/api/orgs/acme/projects/core/tickets/sections?tags=backend",
  "/api/orgs/acme/projects/core/tickets/sections?tags=perf",
  "/api/orgs/acme/projects/core/tickets/sections?type=bug",
  "/api/orgs/acme/projects/core/tickets/sections?type=feat",
  "/api/orgs/acme/projects/core/tickets/sections?assignee=mine",
  `/api/orgs/acme/projects/core/tickets/sections?q=postgres&sort=${SORT_CREATED}`,
  "/api/orgs/acme/projects/web/tickets/sections",
  `/api/orgs/acme/projects/web/tickets/sections?sort=${SORT_TITLE}`,
  "/api/orgs/acme/projects/web/tickets/sections?tags=backend",
  "/api/orgs/acme/projects/web/tickets/sections?priority=high",
  "/api/orgs/acme/projects/mobile/tickets/sections",
  `/api/orgs/acme/projects/mobile/tickets/sections?sort=${SORT_UPDATED}`
]

const sprintSectionQueries = [
  "/api/orgs/acme/projects/core/tickets/sprint-sections",
  `/api/orgs/acme/projects/core/tickets/sprint-sections?sort=${SORT_UPDATED}`,
  "/api/orgs/acme/projects/core/tickets/sprint-sections?priority=high",
  "/api/orgs/acme/projects/core/tickets/sprint-sections?tags=backend",
  "/api/orgs/acme/projects/core/tickets/sprint-sections?type=bug",
  "/api/orgs/acme/projects/core/tickets/sprint-sections?assignee=mine",
  "/api/orgs/acme/projects/web/tickets/sprint-sections",
  `/api/orgs/acme/projects/web/tickets/sprint-sections?sort=${SORT_PRIORITY}`,
  "/api/orgs/acme/projects/web/tickets/sprint-sections?tags=perf",
  "/api/orgs/acme/projects/mobile/tickets/sprint-sections",
  `/api/orgs/acme/projects/mobile/tickets/sprint-sections?sort=${SORT_CREATED}`
]

const inboxQueries = [
  "/api/orgs/acme/inbox/entries",
  "/api/orgs/acme/inbox/entries?state=active",
  "/api/orgs/acme/inbox/entries?state=unread",
  "/api/orgs/acme/inbox/entries?state=all",
  "/api/orgs/acme/inbox/entries?limit=20",
  "/api/orgs/acme/inbox/entries?limit=50"
]

const mineQueries = [
  "/api/orgs/acme/tickets/mine",
  "/api/orgs/acme/tickets/mine?finished=include",
  "/api/orgs/acme/tickets/mine?q=postgres",
  "/api/orgs/acme/tickets/mine?q=webhook",
  "/api/orgs/acme/tickets/mine?q=caching",
  "/api/orgs/acme/tickets/mine?q=sidebar",
  "/api/orgs/acme/tickets/mine?q=latency",
  "/api/orgs/acme/tickets/mine?finished=include&q=sprint"
]

const accessibleSlugs = ["core", "web", "mobile"]
const textSearchTargets = []
for (const slug of accessibleSlugs) {
  for (const term of searchTerms) {
    textSearchTargets.push(
      `/api/orgs/acme/projects/${slug}/tickets/text-search?q=${term}`
    )
  }
}

const ticketGetTargets = []
for (let i = 0; i < 60; i++) {
  ticketGetTargets.push(
    `/api/orgs/acme/projects/core/tickets/${core.ticketIds[i * 5]}`
  )
}
for (let i = 0; i < 40; i++) {
  ticketGetTargets.push(
    `/api/orgs/acme/projects/web/tickets/${web.ticketIds[i * 5]}`
  )
}
for (let i = 0; i < 20; i++) {
  ticketGetTargets.push(
    `/api/orgs/acme/projects/mobile/tickets/${mobile.ticketIds[i * 5]}`
  )
}

const activityTargets = []
for (let i = 0; i < 50; i++) {
  activityTargets.push(
    `/api/orgs/acme/projects/core/tickets/${core.ticketIds[i * 6]}/activity`
  )
}
for (let i = 0; i < 30; i++) {
  activityTargets.push(
    `/api/orgs/acme/projects/web/tickets/${web.ticketIds[i * 6]}/activity`
  )
}

const contentTargets = []
for (let i = 0; i < 20; i++) {
  const start = i * 8
  contentTargets.push({
    url: "/api/orgs/acme/projects/core/tickets/content",
    body: JSON.stringify({
      ids: core.ticketIds.slice(start, start + 8),
      kinds: ["Detail", "Comments", "Activity", "Subscribers", "Children"]
    })
  })
}
for (let i = 0; i < 12; i++) {
  const start = i * 8
  contentTargets.push({
    url: "/api/orgs/acme/projects/web/tickets/content",
    body: JSON.stringify({
      ids: web.ticketIds.slice(start, start + 8),
      kinds: ["Detail", "Comments", "Activity", "Subscribers", "Children"]
    })
  })
}

const ENDPOINTS = [
  { name: "me", rate: 60, weight: 8 },
  { name: "pins_list", rate: 60, weight: 8 },
  { name: "inbox_list", rate: 40, weight: 8 },
  { name: "tickets_mine", rate: 40, weight: 8 },
  { name: "tickets_recent", rate: 40, weight: 8 },
  { name: "projects_get", rate: 60, weight: 8 },
  { name: "tickets_sections", rate: 40, weight: 12 },
  { name: "tickets_sprint_sections", rate: 30, weight: 10 },
  { name: "tickets_text_search", rate: 20, weight: 6 },
  { name: "tickets_get", rate: 50, weight: 12 },
  { name: "tickets_content", rate: 20, weight: 6 },
  { name: "tickets_activity", rate: 50, weight: 6 }
]

const endpointTrends = {}
const endpointErrors = {}
for (const ep of ENDPOINTS) {
  endpointTrends[ep.name] = new Trend(`ep_${ep.name}_duration`, true)
  endpointErrors[ep.name] = new Rate(`ep_${ep.name}_errors`)
}
const combinedTrend = new Trend("combined_duration", true)
const combinedErrors = new Rate("combined_errors")

const weightedList = []
for (const ep of ENDPOINTS) {
  for (let i = 0; i < ep.weight; i++) weightedList.push(ep.name)
}

const invokeEndpoint = (name, iter) => {
  let res
  switch (name) {
    case "me":
      res = http.get(`${BASE_URL}/api/me`, {
        headers: pickUser(iter),
        tags: { endpoint: name }
      })
      break
    case "pins_list":
      res = http.get(`${BASE_URL}/api/orgs/acme/pins`, {
        headers: pickUser(iter),
        tags: { endpoint: name }
      })
      break
    case "inbox_list":
      res = http.get(`${BASE_URL}${inboxQueries[iter % inboxQueries.length]}`, {
        headers: pickUser(iter),
        tags: { endpoint: name }
      })
      break
    case "tickets_mine":
      res = http.get(`${BASE_URL}${mineQueries[iter % mineQueries.length]}`, {
        headers: pickUser(iter),
        tags: { endpoint: name }
      })
      break
    case "tickets_recent":
      res = http.get(`${BASE_URL}/api/orgs/acme/tickets/recent`, {
        headers: pickUser(iter),
        tags: { endpoint: name }
      })
      break
    case "projects_get": {
      const slug = accessibleSlugs[iter % accessibleSlugs.length]
      res = http.get(`${BASE_URL}/api/orgs/acme/projects/${slug}`, {
        headers: pickUser(iter),
        tags: { endpoint: name }
      })
      break
    }
    case "tickets_sections":
      res = http.get(
        `${BASE_URL}${sectionQueries[iter % sectionQueries.length]}`,
        {
          headers: pickUser(iter),
          tags: { endpoint: name }
        }
      )
      break
    case "tickets_sprint_sections":
      res = http.get(
        `${BASE_URL}${sprintSectionQueries[iter % sprintSectionQueries.length]}`,
        {
          headers: pickUser(iter),
          tags: { endpoint: name }
        }
      )
      break
    case "tickets_text_search":
      res = http.get(
        `${BASE_URL}${textSearchTargets[iter % textSearchTargets.length]}`,
        {
          headers: pickUser(iter),
          tags: { endpoint: name }
        }
      )
      break
    case "tickets_get":
      res = http.get(
        `${BASE_URL}${ticketGetTargets[iter % ticketGetTargets.length]}`,
        {
          headers: pickUser(iter),
          tags: { endpoint: name }
        }
      )
      break
    case "tickets_content": {
      const target = contentTargets[iter % contentTargets.length]
      res = http.post(`${BASE_URL}${target.url}`, target.body, {
        headers: pickJsonUser(iter),
        tags: { endpoint: name }
      })
      break
    }
    case "tickets_activity":
      res = http.get(
        `${BASE_URL}${activityTargets[iter % activityTargets.length]}`,
        {
          headers: pickUser(iter),
          tags: { endpoint: name }
        }
      )
      break
  }
  const ok = check(res, { "status is 200": (r) => r.status === 200 })
  return { duration: res.timings.duration, failed: !ok }
}

const parseSeconds = (s) => Number(String(s).replace(/s$/, ""))
const isoSec = parseSeconds(DURATION_ISOLATED)
const scenarios = {}
let offsetSec = 0

scenarios.warmup = {
  executor: "constant-arrival-rate",
  exec: "runWarmup",
  rate: Math.max(10, Math.round(40 * RATE_SCALE)),
  timeUnit: "1s",
  duration: "3s",
  preAllocatedVUs: 10,
  maxVUs: 40,
  startTime: "0s"
}
offsetSec += 4

const mode = __ENV.MODE || "all"

if (mode === "all" || mode === "isolated") {
  for (const ep of ENDPOINTS) {
    const rate = Math.max(5, Math.round(ep.rate * RATE_SCALE))
    scenarios[`iso_${ep.name}`] = {
      executor: "constant-arrival-rate",
      exec: "runIsolated",
      env: { TARGET_EP: ep.name },
      rate,
      timeUnit: "1s",
      duration: DURATION_ISOLATED,
      preAllocatedVUs: Math.min(40, Math.max(10, Math.ceil(rate / 2))),
      maxVUs: 120,
      startTime: `${offsetSec}s`
    }
    offsetSec += isoSec + 1
  }
}

if (mode === "all" || mode === "combined") {
  const combinedRate = Math.max(20, Math.round(100 * RATE_SCALE))
  scenarios.combined = {
    executor: "constant-arrival-rate",
    exec: "runCombined",
    rate: combinedRate,
    timeUnit: "1s",
    duration: DURATION_COMBINED,
    preAllocatedVUs: 40,
    maxVUs: 200,
    startTime: `${offsetSec}s`
  }
}

export const options = {
  scenarios,
  summaryTrendStats: ["med", "p(95)", "p(99)", "avg", "max", "count"],
  discardResponseBodies: true
}

export function runWarmup() {
  const iter = exec.scenario.iterationInTest
  const name = weightedList[iter % weightedList.length]
  invokeEndpoint(name, iter)
}

export function runIsolated() {
  const name = __ENV.TARGET_EP
  const iter = exec.scenario.iterationInTest
  const { duration, failed } = invokeEndpoint(name, iter)
  endpointTrends[name].add(duration)
  endpointErrors[name].add(failed)
}

export function runCombined() {
  const iter = exec.scenario.iterationInTest
  const name = weightedList[iter % weightedList.length]
  const { duration, failed } = invokeEndpoint(name, iter)
  combinedTrend.add(duration)
  combinedErrors.add(failed)
}
