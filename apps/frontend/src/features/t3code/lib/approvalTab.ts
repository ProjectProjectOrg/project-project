export const T3CODE_CONNECTED_CHANNEL = "pp:t3code-connected"

// Must open during the click, before the server answers, or the browser blocks it as a popup.
export const openApprovalTab = () => {
  const tab = window.open("", "_blank")
  if (tab !== null) tab.opener = null
  return tab
}

export const showApproval = (tab: Window | null, authorizeUrl: string) => {
  if (tab === null) window.location.assign(authorizeUrl)
  else tab.location.replace(authorizeUrl)
}

export const announceConnected = () => {
  const channel = new BroadcastChannel(T3CODE_CONNECTED_CHANNEL)
  // A BroadcastChannel only reaches same-origin tabs and takes no target origin.
  // oxlint-disable-next-line unicorn/require-post-message-target-origin
  channel.postMessage("connected")
  channel.close()
  window.close()
}
