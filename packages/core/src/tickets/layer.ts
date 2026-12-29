import * as Layer from "effect/Layer"

import * as TicketBranches from "../git/TicketBranches"
import * as TicketGitIO from "../git/TicketGitIO"
import * as TicketGitSync from "../git/TicketGitSync"
import * as TicketCommands from "./TicketCommands"
import * as TicketMoves from "./TicketMoves"
import * as TicketQueries from "./TicketQueries"
import * as TicketView from "./TicketView"

export const layer = Layer.mergeAll(
  TicketQueries.layer,
  TicketCommands.layer,
  TicketMoves.layer,
  TicketBranches.layer,
  TicketGitSync.layer
).pipe(Layer.provide([TicketView.layer, TicketGitIO.layer]))
