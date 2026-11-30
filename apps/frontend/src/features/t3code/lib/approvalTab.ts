/** The connections page in the approval tab tells the member's other tabs it connected. */
export const T3CODE_CONNECTED_CHANNEL = "pp:t3code-connected"

/**
 * Opens an empty tab for T3 Code's approval page. It has to open during the
 * click, before the server answers, or the browser blocks it as a popup. The
 * tab gets no handle back to ProjectProject before it leaves for T3 Code.
 * Null when the browser blocked it anyway.
 */
export const openApprovalTab = () => {
  const tab = window.open("", "_blank")
  if (tab !== null) tab.opener = null
  return tab
}

/** Sends the approval tab to T3 Code, or this tab when no tab could open. */
export const showApproval = (tab: Window | null, authorizeUrl: string) => {
  if (tab === null) window.location.assign(authorizeUrl)
  else tab.location.replace(authorizeUrl)
}

/** Tells the tab that started connecting, then closes this one if the browser allows it. */
export const announceConnected = () => {
  const channel = new BroadcastChannel(T3CODE_CONNECTED_CHANNEL)
  // A BroadcastChannel only reaches same-origin tabs and takes no target origin.
  // oxlint-disable-next-line unicorn/require-post-message-target-origin
  channel.postMessage("connected")
  channel.close()
  window.close()
}
