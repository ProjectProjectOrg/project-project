import { RegistryContext } from "@effect/atom-react"
import { useNavigate } from "@tanstack/react-router"
import { useContext } from "react"

import { useDocsProject } from "@/features/docs/hooks/useDocsProject"
import {
  createUntitledDoc,
  type NewDocTarget
} from "@/features/docs/lib/createUntitledDoc"

export function useCreateDoc() {
  const registry = useContext(RegistryContext)
  const navigate = useNavigate()
  const project = useDocsProject()
  return (target: Omit<NewDocTarget, "project">) =>
    void createUntitledDoc(registry, { ...target, project }, (to, search) =>
      navigate({ to, search })
    )
}
