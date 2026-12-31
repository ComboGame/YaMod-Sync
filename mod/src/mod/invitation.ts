export const QUICK_ROOM = "Вместе";
export const INVITE_SCHEME = "ymx-room";
const hostname = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.trycloudflare\\.com";
const publicUrl = new RegExp("^https://(" + hostname + ")/join#([A-Za-z0-9_-]{32})$");
const deepLink = new RegExp("^" + INVITE_SCHEME + "://join/(" + hostname + ")#([A-Za-z0-9_-]{32})$");

/** Only our exact invitation format. No arbitrary WebSocket URLs or account credentials. */
export function parseInvitation(value: string) {
  const match = publicUrl.exec(value.trim()) ?? deepLink.exec(value.trim());
  if (!match) return null;
  const [, host, password] = match;
  return { link: `https://${host}/join#${password}`, relay: `wss://${host}/sync`, password: password!, room: QUICK_ROOM };
}

export function fromCommandLine(args: string[]) {
  const url = args.find((arg) => arg.startsWith(INVITE_SCHEME + "://"));
  return url ? parseInvitation(url)?.link ?? null : null;
}
