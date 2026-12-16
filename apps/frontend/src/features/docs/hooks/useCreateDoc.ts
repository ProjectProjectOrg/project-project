import { RegistryContext } from "@effect/atom-react"
import { useNavigate } from "@tanstack/react-router"
import { useContext } from "react"

import {
  createUntitledDoc,
  type NewDocTarget
} from "@/features/docs/lib/createUntitledDoc"

export function useCreateDoc() {
  const registry = useContext(RegistryContext)
  const navigate = useNavigate()
  return (target: NewDocTarget) =>
    createUntitledDoc(registry, target, (to) => void navigate({ to }))
}
