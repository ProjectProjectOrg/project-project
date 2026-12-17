import type { Member } from "@pp/shared"
import { createContext, useContext, type ReactNode } from "react"

export type MentionScope = Readonly<{
  orgSlug: string
  slug: string
  members?: ReadonlyArray<Member>
  involved?: ReadonlyArray<string>
  // The project's ticket key ("AV"): with it, pasting "AV-9" makes a chip.
  projectKey?: string
}>

const Ctx = createContext<MentionScope | null>(null)

export const MentionScopeProvider = ({
  scope,
  children
}: {
  scope: MentionScope
  children: ReactNode
}) => <Ctx.Provider value={scope}>{children}</Ctx.Provider>

export const useMentionScope = () => useContext(Ctx)
