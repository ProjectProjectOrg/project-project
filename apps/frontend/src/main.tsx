import { RegistryContext } from "@effect/atom-react"
import { provideEditorMessages } from "@pp/ui/editor/messages"
import { HotkeysProvider } from "@tanstack/react-hotkeys"
import {
  createBrowserHistory,
  createRouter,
  RouterProvider
} from "@tanstack/react-router"
import { LazyMotion } from "motion/react"
import { StrictMode, useSyncExternalStore } from "react"
import ReactDOM from "react-dom/client"

import { SNAPSHOT_STORAGE_KEY } from "./api/querySnapshot"
import { watchWaterfalls } from "./api/waterfalls"
import { createSessionCache } from "./features/auth/lib/sessionCache"
import { signedInViewer } from "./features/auth/lib/viewerCookie"
import { editorMessages } from "./features/editor/editorMessages"
import { appHotkeys } from "./lib/appHotkeys"
import { parseSearch, stringifySearch } from "./lib/searchParams"
import { routeTree } from "./routeTree.gen"
import { authClient } from "./services/AuthClient"

import "./styles.css"

// The editor (@pp/ui/editor) reads its strings from the app's messages.
provideEditorMessages(editorMessages)

// Layout animations need domMax; it loads after the first paint.
const motionFeatures = () =>
  import("./lib/motionFeatures").then((mod) => mod.default)

// The build's id, from index.html; none in development.
const buildId = document.querySelector<HTMLMetaElement>(
  'meta[name="build-id"]'
)?.content

const history = createBrowserHistory()
const sessions = createSessionCache(
  (registry) => {
    const router = createRouter({
      routeTree,
      history,
      parseSearch,
      stringifySearch,
      defaultPreload: "intent",
      scrollRestoration: true,
      scrollToTopSelectors: ["[data-scroll-root]"],
      context: { registry }
    })
    if (import.meta.env.DEV) watchWaterfalls(router, registry)
    return router
  },
  buildId,
  signedInViewer()
)

authClient.$store.atoms.$sessionSignal.listen(sessions.refreshIdentity)
window.addEventListener("focus", sessions.refreshIdentity)
window.addEventListener("pagehide", sessions.persist)
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") sessions.persist()
})
window.addEventListener("storage", (event) => {
  const cleared = event.key === null || event.key === SNAPSHOT_STORAGE_KEY
  if (cleared && event.newValue === null) sessions.distrust()
})

function App() {
  const session = useSyncExternalStore(sessions.subscribe, sessions.getSnapshot)
  if (!session.ready) return null
  return (
    <RegistryContext.Provider key={session.generation} value={session.registry}>
      <HotkeysProvider
        appHotkeys={appHotkeys}
        defaultOptions={{ hotkey: { ignoreDefaultPrevented: true } }}
      >
        <RouterProvider router={session.router} />
      </HotkeysProvider>
    </RegistryContext.Provider>
  )
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof sessions.getSnapshot>["router"]
  }
  interface HistoryState {
    ticketStep?: true
    ticketTitle?: string
  }
}

const rootEl = document.getElementById("root")
if (!rootEl) throw new Error("Root element #root not found")

ReactDOM.createRoot(rootEl).render(
  <StrictMode>
    <LazyMotion features={motionFeatures} strict>
      <App />
    </LazyMotion>
  </StrictMode>
)
