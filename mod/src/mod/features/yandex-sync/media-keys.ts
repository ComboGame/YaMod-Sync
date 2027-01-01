/** The local player may have just one track even when the room has a full queue.
 * renderer.js runs before the player, so we can retain its latest solo handlers. */
export function roomMediaKeys(session: MediaSession | undefined, send: (action: "next" | "prev") => void) {
  let active = false;
  const actions = { nexttrack: "next", previoustrack: "prev" } as const;
  const solo = new Map<MediaSessionAction, MediaSessionActionHandler | null>();
  const set = session?.setActionHandler?.bind(session);
  function apply(action: keyof typeof actions) {
    set?.(action, active ? () => send(actions[action]) : solo.get(action) ?? null);
  }
  if (session && set) {
    session.setActionHandler = (action, handler) => {
      if (action !== "nexttrack" && action !== "previoustrack") return set(action, handler);
      solo.set(action, handler);
      if (!active) set(action, handler);
    };
  }
  return (enabled: boolean) => {
    if (active === enabled) return;
    active = enabled;
    apply("nexttrack");
    apply("previoustrack");
  };
}
