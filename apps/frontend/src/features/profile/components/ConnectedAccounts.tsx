import { useAtomValue } from "@effect/atom-react"
import type { LinkProps } from "@tanstack/react-router"
import * as Result from "effect/reactivity/AsyncResult"

import { me } from "@/features/auth/atoms/auth"
import { figmaProfileAtom } from "@/features/figma/atoms/figma"
import {
  INTEGRATION_GRID_CLASS,
  IntegrationCard,
  IntegrationCardSkeleton,
  type IntegrationTone
} from "@/features/integrations/components/IntegrationDetail"
import type { IntegrationKind } from "@/features/integrations/components/IntegrationLogo"
import {
  accountStatus,
  type ConnectionStatus,
  slackStatus,
  statusOf,
  t3codeStatus
} from "@/features/profile/lib/connectionStatus"
import { slackProfiles } from "@/features/slack/atoms/slack"
import {
  t3codeProfileAtom,
  t3codeProfileRequest
} from "@/features/t3code/atoms/t3code"
import { m } from "@/paraglide/messages"

type Entry = Readonly<{
  kind: IntegrationKind
  name: string
  description: string
  status: ConnectionStatus
  to: LinkProps["to"]
}>

const TONE_ORDER: Readonly<Record<IntegrationTone, number>> = {
  connected: 0,
  attention: 1,
  idle: 2
}

/** Every account a member can connect, connected ones first. */
export function ConnectedAccounts() {
  const viewer = useAtomValue(me())
  const figma = useAtomValue(figmaProfileAtom)
  const slack = useAtomValue(slackProfiles({}))
  const t3code = useAtomValue(t3codeProfileAtom(t3codeProfileRequest()))

  if (
    Result.isInitial(viewer) ||
    Result.isInitial(figma) ||
    Result.isInitial(slack) ||
    Result.isInitial(t3code)
  ) {
    return (
      <div className={INTEGRATION_GRID_CLASS}>
        {Array.from({ length: 5 }, (_, index) => (
          <IntegrationCardSkeleton key={index} />
        ))}
      </div>
    )
  }

  const entries: ReadonlyArray<Entry> = [
    {
      kind: "github",
      name: m.profile_github_title(),
      description: m.profile_connections_github_card(),
      status: statusOf(viewer, (value) => accountStatus(value.personalGithub)),
      to: "/settings/profile/connections/github"
    },
    {
      kind: "everhour",
      name: m.profile_everhour_title(),
      description: m.profile_connections_everhour_card(),
      status: statusOf(viewer, (value) =>
        accountStatus(value.personalEverhour)
      ),
      to: "/settings/profile/connections/everhour"
    },
    {
      kind: "figma",
      name: m.figma_profile_title(),
      description: m.profile_connections_figma_card(),
      status: statusOf(figma, accountStatus),
      to: "/settings/profile/connections/figma"
    },
    {
      kind: "slack",
      name: m.slack_profile_title(),
      description: m.profile_connections_slack_card(),
      status: statusOf(slack, slackStatus),
      to: "/settings/profile/connections/slack"
    },
    {
      kind: "t3code",
      name: m.t3code_profile_title(),
      description: m.profile_connections_t3code_card(),
      status: statusOf(t3code, t3codeStatus),
      to: "/settings/profile/connections/t3code"
    }
  ]

  return (
    <div className={INTEGRATION_GRID_CLASS}>
      {entries
        .toSorted(
          (a, b) => TONE_ORDER[a.status.tone] - TONE_ORDER[b.status.tone]
        )
        .map((entry) => (
          <IntegrationCard
            key={entry.kind}
            kind={entry.kind}
            name={entry.name}
            description={entry.description}
            tone={entry.status.tone}
            status={entry.status.label}
            to={entry.to}
          />
        ))}
    </div>
  )
}
