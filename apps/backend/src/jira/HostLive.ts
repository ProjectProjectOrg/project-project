import { serializeCommentsRegion } from "@pp/core/comments/comments-region"
import * as S3Storage from "@pp/core/storage/S3Storage"
import * as SecretCrypto from "@pp/core/storage/SecretCrypto"
import { JiraHost, JiraPublicationFormat } from "@pp/integration-jira/Host"
import { JiraError } from "@pp/shared"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"

export const JiraHostLive = Layer.effect(
  JiraHost,
  Effect.gen(function* () {
    const secrets = yield* SecretCrypto.SecretCrypto
    return JiraHost.of({
      seal: (plaintext) =>
        secrets
          .seal(plaintext)
          .pipe(
            Effect.mapError(() => new JiraError({ reason: "invalid_response" }))
          ),
      open: (sealed) =>
        secrets
          .open(sealed)
          .pipe(
            Effect.mapError(() => new JiraError({ reason: "invalid_response" }))
          )
    })
  })
)

export const JiraPublicationFormatLive = Layer.succeed(JiraPublicationFormat, {
  serializeCommentsRegion: (comments) =>
    serializeCommentsRegion(
      comments.map((comment) => ({
        ...comment,
        author:
          comment.author.kind === "user"
            ? comment.author
            : {
                kind: "imported" as const,
                displayName: comment.author.displayName,
                source: "jira" as const,
                sourceId: comment.author.accountId
              }
      }))
    ),
  attachmentObjectKey: S3Storage.attachmentObjectKey
})
