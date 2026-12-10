import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import * as Schema from "effect/Schema"

import {
  NotFound,
  AvatarSourceUnavailable,
  DeviceCodeRejected,
  OAuthConsentRejected
} from "../errors"
import { Authentication } from "./Authentication"
import { DeviceSignIn, OAuthApplication } from "./OAuthApplication"
import { SignInProvider } from "./SignInProvider"
import { Me, UpdateUserSettingsInput, UserSettings } from "./User"

export const AuthGroup = HttpApiGroup.make("auth")
  .add(
    HttpApiEndpoint.get("me", "/me", {
      success: Me
    })
  )
  .add(
    HttpApiEndpoint.patch("updateSettings", "/me/settings", {
      payload: UpdateUserSettingsInput,
      success: UserSettings,
      error: [AvatarSourceUnavailable]
    })
  )
  .middleware(Authentication)

export const PublicAuthGroup = HttpApiGroup.make("publicAuth").add(
  HttpApiEndpoint.get("signInProviders", "/sign-in-providers", {
    success: Schema.Struct({ providers: Schema.Array(SignInProvider) })
  })
)

export const OAuthApplicationsGroup = HttpApiGroup.make("oauthApplications")
  .add(
    HttpApiEndpoint.get("list", "/oauth-applications", {
      success: Schema.Array(OAuthApplication)
    })
  )
  .add(
    HttpApiEndpoint.delete("revoke", "/oauth-applications/:id", {
      params: Schema.Struct({ id: Schema.String }),
      success: Schema.Struct({ ok: Schema.Literal(true) }),
      error: NotFound
    })
  )
  .add(
    HttpApiEndpoint.post("consent", "/oauth-applications/consent", {
      payload: Schema.Struct({
        accept: Schema.Boolean,
        oauth_query: Schema.String
      }),
      success: Schema.Struct({ redirectURI: Schema.String }),
      error: [OAuthConsentRejected]
    })
  )
  .add(
    HttpApiEndpoint.get("deviceSignIn", "/oauth-applications/device", {
      query: Schema.Struct({ user_code: Schema.String }),
      success: DeviceSignIn,
      error: [DeviceCodeRejected]
    })
  )
  .add(
    HttpApiEndpoint.post("decideDeviceSignIn", "/oauth-applications/device", {
      payload: Schema.Struct({
        userCode: Schema.String,
        approve: Schema.Boolean
      }),
      success: Schema.Struct({ ok: Schema.Literal(true) }),
      error: [DeviceCodeRejected]
    })
  )
  .middleware(Authentication)

export const PublicOAuthGroup = HttpApiGroup.make("publicOAuth").add(
  HttpApiEndpoint.get("publicClient", "/oauth-applications/public", {
    query: Schema.Struct({ client_id: Schema.String }),
    success: Schema.Struct({ name: Schema.NullOr(Schema.String) }),
    error: [NotFound]
  })
)
