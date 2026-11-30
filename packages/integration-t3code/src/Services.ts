import * as Layer from "effect/Layer"

import * as Connections from "./Connections"
import * as Launch from "./Launch"
import * as LaunchSettings from "./LaunchSettings"

export const T3CodeServicesLive = Launch.layer.pipe(
  Layer.provideMerge(LaunchSettings.layer),
  Layer.provideMerge(Connections.layer)
)
