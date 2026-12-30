declare const PP_BUILD: string | undefined

export const buildVersion =
  typeof PP_BUILD === "undefined" ? "dev" : PP_BUILD.replace(/^v/, "")
