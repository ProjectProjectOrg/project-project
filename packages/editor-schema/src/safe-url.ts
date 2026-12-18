const SAFE_PROTOCOL = /^(https?|ircs?|mailto|xmpp)$/i

export const safeUrl = (url: string) => {
  const colon = url.indexOf(":")
  const notProtocol = [url.indexOf("?"), url.indexOf("#"), url.indexOf("/")]
  return colon === -1 ||
    notProtocol.some((index) => index !== -1 && colon > index) ||
    SAFE_PROTOCOL.test(url.slice(0, colon))
    ? url
    : ""
}
