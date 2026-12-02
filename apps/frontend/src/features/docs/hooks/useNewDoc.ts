import { RegistryContext } from "@effect/atom-react"
import { useContext } from "react"

import { useOpenCommandMenu } from "@/features/command-menu/hooks/useOpenCommandMenu"
import { newDocRequest } from "@/features/docs/atoms/newDoc"

export function useNewDoc(orgSlug: string, slug: string) {
  const registry = useContext(RegistryContext)
  const open = useOpenCommandMenu(orgSlug)
  return (folder: string | null) => {
    registry.set(newDocRequest, { orgSlug, slug, folder })
    open("createDoc")
  }
}
