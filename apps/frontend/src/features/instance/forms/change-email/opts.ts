import { InstanceEmailChange } from "@pp/shared"
import * as Schema from "effect/Schema"

import { appFormOptions, validateAfterSubmit } from "@/lib/form"

export const changeEmailFormOpts = (email: string) =>
  appFormOptions({
    defaultValues: { email },
    validators: [
      validateAfterSubmit(Schema.toStandardSchemaV1(InstanceEmailChange))
    ]
  })
