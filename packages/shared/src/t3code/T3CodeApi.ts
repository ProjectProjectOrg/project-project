import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"

import { Authentication } from "../auth/Authentication"
import {
  T3CodeAddressInvalid,
  T3CodeError,
  T3CodeNotConnected
} from "../errors"
import {
  ConnectT3CodeInput,
  PersonalT3Code,
  T3CodeAuthorization
} from "./T3Code"

export const T3CodeGroup = HttpApiGroup.make("t3code")
  .add(
    HttpApiEndpoint.get("profile", "/integrations/t3code/profile", {
      success: PersonalT3Code
    })
  )
  .add(
    HttpApiEndpoint.post("connect", "/integrations/t3code/connect", {
      payload: ConnectT3CodeInput,
      success: T3CodeAuthorization,
      error: [T3CodeAddressInvalid, T3CodeError]
    })
  )
  .add(
    HttpApiEndpoint.post("checkProfile", "/integrations/t3code/profile/check", {
      success: PersonalT3Code,
      error: [T3CodeNotConnected]
    })
  )
  .add(
    HttpApiEndpoint.delete(
      "disconnectProfile",
      "/integrations/t3code/profile",
      {
        success: PersonalT3Code
      }
    )
  )
  .middleware(Authentication)
