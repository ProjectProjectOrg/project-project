import { cliOAuthClient } from "@pp/shared"
import * as Schema from "effect/Schema"

import { appFormOptions, validateAfterSubmit } from "@/lib/form"

export const deviceCodeFormOpts = appFormOptions({
  defaultValues: { userCode: "" },
  validators: [
    validateAfterSubmit(
      Schema.toStandardSchemaV1(
        Schema.Struct({
          userCode: Schema.String.check(
            Schema.isMinLength(cliOAuthClient.deviceCodeLength)
          )
        })
      )
    )
  ]
})
