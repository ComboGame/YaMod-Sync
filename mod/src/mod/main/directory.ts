import crypto from "node:crypto";
import { directoryRelay } from "../invitation";

const endpoint = "https://aalhxvmkvpwgconfpxjn.supabase.co/rest/v1/rpc/ymx";
const apikey = "sb_publishable_cZjqgbr3yU1EAer2rg9BsQ_7fearJHI";

export type Card = {
  id: string; title: string; host: string; capacity: number; people: number;
  locked: boolean; presenter?: string | null; track?: string | null;
};
export type CreateRoom = {
  title: string; capacity: number; control: boolean; provider: "auto" | "cloudflare";
  access: "hidden" | "public" | "password"; presenter: boolean; track: boolean;
};

const validId = (id: unknown) => typeof id === "string" && /^[a-f0-9]{32}$/.test(id);
export function validCard(c: any): c is Card {
  return !!c && validId(c.id) && !!directoryRelay(c.host) && typeof c.title === "string" &&
    c.title.length > 0 && c.title.length <= 96 && typeof c.locked === "boolean" &&
    Number.isInteger(c.capacity) && c.capacity >= 2 && c.capacity <= 20 &&
    Number.isInteger(c.people) && c.people >= 1 && c.people <= c.capacity &&
    [c.presenter, c.track].every(v => v == null || typeof v === "string" && v.length <= 200);
}

async function rpc(op: string, data: object) {
  const response = await fetch(endpoint, {
    method: "POST", redirect: "error", credentials: "omit", signal: AbortSignal.timeout(8000),
    headers: { apikey, "Content-Type": "application/json" }, body: JSON.stringify({ op, data }),
  });
  if (!response.ok) throw Error();
  return await response.json() as { rooms?: Card[]; code?: string; error?: string };
}

export async function browse(query: string | string[]) {
  try {
    let result;
    if (Array.isArray(query)) result = await rpc("saved", { ids: query.filter(validId).slice(0, 20) });
    else if (/^[A-F0-9]{8}$/.test(query)) result = await rpc("code", { code: query });
    else if (!query || validId(query)) result = await rpc("list", { after: query });
    else throw Error();
    if (result.error === "slow") return { error: "Слишком много запросов. Повторите через минуту." };
    if (!Array.isArray(result.rooms) || !result.rooms.every(validCard)) throw Error();
    return { rooms: result.rooms };
  } catch {
    return { error: "Каталог недоступен. Можно войти по ссылке или через свой сервер." };
  }
}

export function publication(options: CreateRoom, name: string, status: (text: string, live: boolean) => void) {
  const owner = crypto.randomBytes(32).toString("hex");
  const id = crypto.createHash("sha256").update(owner).digest("hex").slice(0, 32);
  let host = "", active = false, published = false, people = 1, track: string | undefined;
  let timer: ReturnType<typeof setTimeout>;
  const remove = () => rpc("remove", { owner }).catch(() => {});
  async function heartbeat() {
    try {
      const current = { owner, people, track };
      let reply = published ? await rpc("renew", current) : undefined;
      if (!active) return;
      if (!reply || reply.error === "missing") {
        reply = await rpc("publish", {
          ...current, host, title: options.title, capacity: options.capacity,
          locked: options.access === "password", presenter: options.presenter ? name.slice(0, 32) : undefined,
        });
      }
      if (!active) { void remove(); return; }
      if (!reply.code || !/^[A-F0-9]{8}$/.test(reply.code)) throw Error();
      published = true;
      status("В каталоге · код " + reply.code, true);
    } catch {
      if (active) status("Нет связи с каталогом. Ссылка работает. Повтор через 30 с.", false);
    }
    if (active) timer = setTimeout(heartbeat, 30000);
  }
  return {
    id,
    start(address: string) {
      if (options.access === "hidden" || active || !directoryRelay(address)) return;
      active = true;
      host = address;
      void heartbeat();
    },
    snapshot(snapshot: { peers: number; track?: { title: string } }) {
      if (Number.isInteger(snapshot.peers)) people = Math.max(1, Math.min(options.capacity, snapshot.peers));
      track = options.track && typeof snapshot.track?.title === "string" ? snapshot.track.title.slice(0, 100) : undefined;
    },
    close() {
      if (!active) return;
      active = false;
      clearTimeout(timer);
      void remove();
    },
  };
}
