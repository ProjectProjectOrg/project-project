import { getLocale } from "@/paraglide/runtime"

export const dateLocale = () => {
  const locale = getLocale()
  return locale === "en" ? "en-GB" : locale
}
