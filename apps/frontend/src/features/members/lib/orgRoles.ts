import type { OrgRole } from "@pp/shared"
import { Crown, ShieldCheck, UserRound } from "@pp/ui/icons"

import type { RoleMeta } from "@/features/members/components/MemberList"
import { m } from "@/paraglide/messages"

export const ORG_ROLE_META: Readonly<Record<OrgRole, RoleMeta>> = {
  owner: { label: () => m.members_role_owner(), icon: Crown, tone: "muted" },
  admin: {
    label: () => m.members_role_admin(),
    icon: ShieldCheck,
    tone: "muted"
  },
  member: {
    label: () => m.members_role_member(),
    icon: UserRound,
    tone: "muted"
  },
  guest: {
    label: () => m.members_role_guest(),
    icon: UserRound,
    tone: "muted"
  }
}
