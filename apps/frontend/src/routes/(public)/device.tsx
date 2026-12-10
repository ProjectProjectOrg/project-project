import { createFileRoute } from "@tanstack/react-router"

import { DeviceSignInPage } from "@/features/oauth/components/DeviceSignInPage"

export const Route = createFileRoute("/(public)/device")({
  component: DeviceSignInPage
})
