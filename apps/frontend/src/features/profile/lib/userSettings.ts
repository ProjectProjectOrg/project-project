import type { UpdateUserSettingsInput, User } from "@pp/shared"

export const applySettingsPatch = <U extends User>(
  user: U,
  patch: UpdateUserSettingsInput
) => {
  const chosen =
    patch.avatarSource === undefined
      ? undefined
      : user.avatarOptions.find(
          (option) => option.source === patch.avatarSource
        )
  return {
    ...user,
    image: chosen === undefined ? user.image : chosen.image,
    settings: {
      avatarSource: patch.avatarSource ?? user.settings.avatarSource,
      editorPreference:
        patch.editorPreference ?? user.settings.editorPreference,
      chipColors: patch.chipColors ?? user.settings.chipColors,
      timeZone: patch.timeZone ?? user.settings.timeZone
    }
  } satisfies U
}
