import { useAtomValue } from "@effect/atom-react"
import { Button } from "@pp/ui/button"
import { getRouteApi, Link } from "@tanstack/react-router"

import { AsyncView } from "@/components/shell/AsyncView"
import { SettingsGroup } from "@/components/shell/settings/SettingsGroup"
import {
  SettingsRow,
  SettingsSection
} from "@/components/shell/settings/SettingsSection"
import { SettingsSkeleton } from "@/components/shell/settings/SettingsSkeleton"
import {
  IntegrationDetail,
  orgIntegrationsBack,
  IntegrationStatus
} from "@/features/integrations/components/IntegrationDetail"
import { IntegrationProjects } from "@/features/integrations/components/IntegrationProjects"
import { useSlackState } from "@/features/integrations/hooks/useOrgIntegrations"
import {
  slackOrg,
  slackOrgRequest,
  slackProfiles
} from "@/features/slack/atoms/slack"
import { SlackAppSetup } from "@/features/slack/components/AppSetup"
import { SlackConnectionForm } from "@/features/slack/forms/slack-connection"
import { useSlackOrgPolling } from "@/features/slack/hooks/useSlackOrgPolling"
import { useOrgActor } from "@/hooks/useActor"
import { m } from "@/paraglide/messages"

const routeApi = getRouteApi(
  "/_authed/settings/orgs/$orgSlug/integrations/slack"
)

export function SlackIntegrationPage() {
  const { orgSlug } = routeApi.useParams()
  const canManage = useOrgActor(orgSlug).call("slack", "orgStatus")
  const state = useSlackState(orgSlug, canManage)
  useSlackOrgPolling(orgSlug, canManage)

  return (
    <IntegrationDetail
      back={orgIntegrationsBack(orgSlug)}
      kind="slack"
      name={m.slack_heading()}
      description={m.org_integrations_slack_card()}
      about={m.org_integrations_slack_about()}
      meta={[
        ...(canManage
          ? [
              {
                label: m.org_integrations_meta_status(),
                value: (
                  <IntegrationStatus tone={state.tone} label={state.label} />
                )
              }
            ]
          : []),
        {
          label: m.org_integrations_meta_category(),
          value: m.org_integrations_category_communication()
        },
        {
          label: m.org_integrations_meta_scope(),
          value: m.org_integrations_scope_org()
        }
      ]}
    >
      {canManage ? (
        <SlackContent orgSlug={orgSlug} />
      ) : (
        <p className="text-body text-muted-foreground">{m.slack_forbidden()}</p>
      )}
    </IntegrationDetail>
  )
}

function SlackContent({ orgSlug }: Readonly<{ orgSlug: string }>) {
  const result = useAtomValue(slackOrg(slackOrgRequest(orgSlug)))
  return (
    <AsyncView
      result={result}
      contained
      onInitial={() => <SettingsSkeleton />}
      onSuccess={({ value }) => (
        <>
          <SlackConnectionForm orgSlug={orgSlug} status={value} />
          {value.connection ? (
            <>
              <SettingsSection>
                <SettingsGroup>
                  <PersonalAccountRow orgSlug={orgSlug} />
                </SettingsGroup>
              </SettingsSection>
              <IntegrationProjects orgSlug={orgSlug} />
              <SettingsSection title={m.slack_app_configuration()}>
                <SlackAppSetup orgSlug={orgSlug} includeCreate={false} />
              </SettingsSection>
            </>
          ) : null}
        </>
      )}
    />
  )
}

function PersonalAccountRow({ orgSlug }: Readonly<{ orgSlug: string }>) {
  const profiles = useAtomValue(slackProfiles({}))
  return (
    <AsyncView
      result={profiles}
      contained
      onInitial={() => (
        <SettingsRow
          label={m.slack_personal_label()}
          description={
            <span className="block h-3 w-40 animate-pulse rounded bg-muted" />
          }
        />
      )}
      onSuccess={({ value }) => (
        <SettingsRow
          label={m.slack_personal_label()}
          description={
            value.some(
              (profile) => profile.orgSlug === orgSlug && profile.slackUserId
            )
              ? m.org_integrations_personal_connected()
              : m.org_integrations_personal_not_connected()
          }
        >
          <Button
            variant="tertiary"
            size="sm"
            render={<Link to="/settings/profile/connections/slack" />}
          >
            {m.org_integrations_personal_button()}
          </Button>
        </SettingsRow>
      )}
    />
  )
}
