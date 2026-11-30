import { createFileRoute } from "@tanstack/react-router"
import * as Effect from "effect/Effect"
import * as Registry from "effect/reactivity/AtomRegistry"

import { figmaProfileAtom } from "@/features/figma/atoms/figma"
import { ConnectedAccounts } from "@/features/profile/components/ConnectedAccounts"
import { slackProfiles } from "@/features/slack/atoms/slack"
import {
  t3codeProfileAtom,
  t3codeProfileRequest
} from "@/features/t3code/atoms/t3code"
import { m } from "@/paraglide/messages"

export const Route = createFileRoute("/_authed/settings/profile/connections/")({
  component: ConnectedAccounts,
  loader: async ({ context: { registry }, abortController }) => {
    await Effect.runPromiseExit(
      Effect.all(
        [
          Registry.getResult(registry, figmaProfileAtom),
          Registry.getResult(registry, slackProfiles({})),
          Registry.getResult(
            registry,
            t3codeProfileAtom(t3codeProfileRequest())
          )
        ],
        { concurrency: "unbounded", mode: "result" }
      ),
      { signal: abortController.signal }
    )
    return {
      page: {
        heading: m.profile_section_connections_title(),
        description: m.profile_section_connections_description()
      }
    }
  }
})
