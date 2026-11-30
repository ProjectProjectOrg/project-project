import { useAtomSet, useAtomValue } from "@effect/atom-react"
import { Button } from "@pp/ui/button"
import { ConfirmButton } from "@pp/ui/confirm-button"
import * as Exit from "effect/Exit"
import * as Result from "effect/reactivity/AsyncResult"
import { type FormEvent, useState } from "react"

import { SettingsRow } from "@/components/shell/settings/SettingsSection"
import { SettingsInput } from "@/components/shell/settings/SettingsTextField"
import {
  connectEverhourProfileAtom,
  disconnectEverhourProfileAtom
} from "@/features/everhour/atoms/everhour"
import { describeCause } from "@/lib/errorMessage"
import { m } from "@/paraglide/messages"

/** The member's Everhour API key: paste one to connect, a new one to replace it. */
export function EverhourApiKeyRow({
  connected,
  lastCheckError
}: Readonly<{ connected: boolean; lastCheckError: string | null }>) {
  const [apiKey, setApiKey] = useState("")
  const connect = useAtomSet(connectEverhourProfileAtom, {
    mode: "promiseExit"
  })
  const disconnect = useAtomSet(disconnectEverhourProfileAtom, {
    mode: "promiseExit"
  })
  const connectState = useAtomValue(connectEverhourProfileAtom)
  const disconnectState = useAtomValue(disconnectEverhourProfileAtom)
  const waiting = connectState.waiting || disconnectState.waiting
  const error = Result.isFailure(connectState)
    ? m.profile_everhour_connect_error()
    : Result.isFailure(disconnectState)
      ? m.profile_everhour_disconnect_error()
      : lastCheckError

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = apiKey.trim()
    if (!trimmed) return
    const exit = await connect({ apiKey: trimmed })
    if (Exit.isSuccess(exit)) setApiKey("")
  }

  return (
    <SettingsRow
      layout="stacked"
      label={m.profile_everhour_api_key_label()}
      description={
        connected
          ? m.profile_everhour_api_key_stored()
          : m.profile_everhour_disconnected_description()
      }
      error={error}
    >
      <div className="flex flex-wrap items-center gap-2">
        <form className="flex flex-1 items-center gap-2" onSubmit={submit}>
          <SettingsInput
            type="password"
            value={apiKey}
            autoComplete="off"
            placeholder={m.profile_everhour_api_key_placeholder()}
            onChange={(event) => setApiKey(event.target.value)}
          />
          <Button
            type="submit"
            size="md"
            variant={connected ? "tertiary" : "primary"}
            disabled={waiting || !apiKey.trim()}
          >
            {connected
              ? m.profile_everhour_update_button()
              : m.profile_everhour_connect_button()}
          </Button>
        </form>
        {connected ? (
          <ConfirmButton.Root>
            <ConfirmButton.Trigger
              type="button"
              variant="tertiary"
              size="md"
              disabled={waiting}
            >
              {m.profile_everhour_disconnect_button()}
            </ConfirmButton.Trigger>
            <ConfirmButton.Confirm>
              <ConfirmButton.Action
                cancelLabel={m.common_cancel_button()}
                describeError={describeCause}
                prompt={m.profile_everhour_disconnect_confirm()}
                label={m.profile_everhour_disconnect_button()}
                onConfirm={async () => Exit.isSuccess(await disconnect())}
              />
            </ConfirmButton.Confirm>
          </ConfirmButton.Root>
        ) : null}
      </div>
    </SettingsRow>
  )
}
