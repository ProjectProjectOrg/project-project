import { it } from "@effect/vitest"
import { GitHubError } from "@pp/shared"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as Scope from "effect/Scope"
import { afterEach, describe, expect, vi } from "vitest"

import { appAuth, fetchWithTimeout } from "./appAuth"
import { GITHUB_REQUEST_TIMEOUT } from "./request"

const credentials = {
  githubAppId: "123",
  privateKey:
    "-----BEGIN RSA PRIVATE KEY-----\\nfake\\n-----END RSA PRIVATE KEY-----",
  clientId: "client-id",
  clientSecret: "client-secret"
}

describe("appAuth", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it.effect(
    "aborts OAuth token exchange at the shared GitHub request deadline",
    () =>
      Effect.gen(function* () {
        const deadline = yield* Scope.make()
        const timeoutSpy = vi
          .spyOn(AbortSignal, "timeout")
          .mockReturnValue(
            yield* Effect.abortSignal.pipe(Scope.provide(deadline))
          )
        let signal: AbortSignal | undefined
        const fetchMock = Object.assign(
          vi.fn((_input: string | URL | Request, init?: RequestInit) => {
            signal = init?.signal ?? undefined
            return new Promise<Response>((_resolve, reject) => {
              signal?.addEventListener(
                "abort",
                () =>
                  reject(
                    new DOMException("The operation was aborted", "AbortError")
                  ),
                { once: true }
              )
            })
          }),
          { preconnect: vi.fn<typeof globalThis.fetch.preconnect>() }
        )
        vi.stubGlobal("fetch", fetchMock)

        const auth = yield* appAuth(credentials).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetchMock)
        )
        const exchange = auth({ type: "oauth-user", code: "code" })

        yield* Effect.promise(() =>
          vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
        )
        yield* Scope.close(deadline, Exit.void)

        yield* Effect.promise(() =>
          expect(exchange).rejects.toMatchObject({
            name: "AbortError",
            status: 500
          })
        )
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(signal?.aborted).toBe(true)
        expect(timeoutSpy).toHaveBeenCalledWith(
          Duration.toMillis(GITHUB_REQUEST_TIMEOUT)
        )
      })
  )

  it.effect("preserves auth setup failures", () =>
    Effect.gen(function* () {
      const error = yield* appAuth({ ...credentials, githubAppId: "" }).pipe(
        Effect.provideService(FetchHttpClient.Fetch, globalThis.fetch),
        Effect.flip
      )
      expect(error).toEqual(
        new GitHubError({
          message: "Error: [@octokit/auth-app] appId option is required"
        })
      )
    })
  )

  it("merges a caller signal with the shared deadline", async () => {
    const timeout = new AbortController()
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal)
    const caller = new AbortController()
    let signal: AbortSignal | undefined
    const fetchMock = Object.assign(
      vi.fn((_input: string | URL | Request, init?: RequestInit) => {
        signal = init?.signal ?? undefined
        return Promise.resolve(new Response())
      }),
      { preconnect: vi.fn<typeof globalThis.fetch.preconnect>() }
    )
    vi.stubGlobal("fetch", fetchMock)

    await fetchWithTimeout(fetchMock, "https://github.test", {
      signal: caller.signal
    })
    caller.abort()

    expect(signal?.aborted).toBe(true)
    expect(signal).not.toBe(caller.signal)
  })
})
