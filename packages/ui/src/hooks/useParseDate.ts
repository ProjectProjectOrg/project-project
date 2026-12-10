import { lazyModule } from "../lib/lazyModule"

// lib/parseDate with chrono-node, loaded once a reader mounts.
export const useParseDate = lazyModule(() => import("../lib/parseDate"))
