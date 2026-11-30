import type { ReactNode } from "react"

import { SettingsGroup } from "@/components/shell/settings/SettingsGroup"
import { SettingsSection } from "@/components/shell/settings/SettingsSection"
import {
  type IntegrationBack,
  IntegrationDetail,
  type IntegrationMetaItem,
  IntegrationStatus
} from "@/features/integrations/components/IntegrationDetail"
import type { IntegrationKind } from "@/features/integrations/components/IntegrationLogo"
import type { ConnectionStatus } from "@/features/profile/lib/connectionStatus"
import { m } from "@/paraglide/messages"

const NO_META: ReadonlyArray<IntegrationMetaItem> = []

const connectionsBack = () =>
  ({
    label: m.profile_section_connections_title(),
    to: "/settings/profile/connections"
  }) satisfies IntegrationBack

/**
 * The detail page of one of the member's own accounts: the integration
 * detail layout, leading back to Connected accounts, with its status and the
 * fact that only this member uses it.
 */
export function AccountDetail({
  kind,
  name,
  description,
  about,
  status,
  meta = NO_META,
  children,
  sections
}: Readonly<{
  kind: IntegrationKind
  name: string
  description: string
  about?: ReactNode
  status: ConnectionStatus | null
  meta?: ReadonlyArray<IntegrationMetaItem>
  children: ReactNode
  /** Further sections below the account's own rows. */
  sections?: ReactNode
}>) {
  return (
    <IntegrationDetail
      back={connectionsBack()}
      kind={kind}
      name={name}
      description={description}
      about={about}
      meta={[
        ...(status === null
          ? []
          : [
              {
                label: m.profile_connections_meta_status(),
                value: (
                  <IntegrationStatus tone={status.tone} label={status.label} />
                )
              }
            ]),
        ...meta,
        {
          label: m.profile_connections_meta_scope(),
          value: m.profile_connections_scope_personal()
        }
      ]}
    >
      <SettingsSection>
        <SettingsGroup>{children}</SettingsGroup>
      </SettingsSection>
      {sections}
    </IntegrationDetail>
  )
}
