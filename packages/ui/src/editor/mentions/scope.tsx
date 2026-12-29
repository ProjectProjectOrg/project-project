import { createContext, useContext, type ReactNode } from "react"

export type MentionMember = Readonly<{
  id: string
  name: string
  email: string
  image: string | null
  username?: string | null
}>

export type MentionScope = Readonly<{
  orgSlug: string
  slug: string
  members?: ReadonlyArray<MentionMember>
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
