import { Button } from "@pp/ui/button"
import { Search } from "@pp/ui/icons"

import { useOpenCommandMenu } from "@/features/command-menu/hooks/useOpenCommandMenu"
import { m } from "@/paraglide/messages"

export function MobileSearchButton({ orgSlug }: Readonly<{ orgSlug: string }>) {
  const open = useOpenCommandMenu(orgSlug)
  return (
    <Button
      variant="ghost"
      size="square-9"
      aria-label={m.chrome_sidebar_search()}
      onClick={() => open()}
    >
      <Search className="size-5" strokeWidth={1.75} />
    </Button>
  )
}
