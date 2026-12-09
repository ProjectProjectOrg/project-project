import { Mail } from "@pp/ui/icons"

import {
  GithubMark,
  GoogleMark,
  MicrosoftMark
} from "@/features/auth/components/ProviderMarks"
import { m } from "@/paraglide/messages"

const PROVIDERS = {
  github: { label: () => m.instance_sign_in_github(), Mark: GithubMark },
  google: { label: () => m.instance_sign_in_google(), Mark: GoogleMark },
  microsoft: {
    label: () => m.instance_sign_in_microsoft(),
    Mark: MicrosoftMark
  }
}

const isKnown = (providerId: string): providerId is keyof typeof PROVIDERS =>
  Object.hasOwn(PROVIDERS, providerId)

export const signInMethodLabel = (providerId: string) =>
  isKnown(providerId) ? PROVIDERS[providerId].label() : providerId

// Everyone can sign in with an email link, so it is always the last method.
export const signInMethods = (providerIds: ReadonlyArray<string>) => [
  ...providerIds.map((id) => ({ id, label: signInMethodLabel(id) })),
  { id: "email", label: m.instance_sign_in_email() }
]

export function SignInMark({ id }: Readonly<{ id: string }>) {
  if (isKnown(id)) {
    const { Mark } = PROVIDERS[id]
    return <Mark size={14} />
  }
  return <Mail size={14} strokeWidth={1.75} />
}
