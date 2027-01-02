import { useEffect, useRef, useState } from "react";
import { LockKeyhole, Plus, RefreshCw, Star, X } from "lucide-react";
import { Button } from "@ui/components/ui/button";
import { Input } from "@ui/components/ui/input";
import type { Card, CreateRoom } from "~/mod/main/directory";
import { parseInvitation } from "~/mod/invitation";

type Bookmark = Pick<Card, "id" | "title">;
type Tab = "Активные" | "Избранные" | "Недавние";
const storage = window.yandexMusicMod;
const favourites = "sync/favourites";
const defaults: CreateRoom = {
  title: "Вместе", capacity: 8, access: "hidden", provider: "auto",
  control: false, presenter: false, track: false,
};

let draft = defaults;

export function resetRoomDraft() { draft = defaults; }

export function Directory({ retrying, manual, pending, start, clear, loaded }: {
  retrying: boolean; manual: () => void; pending?: string | null; clear: () => void; loaded: boolean;
  start: (target: CreateRoom | Card | string, pass: string) => void;
}) {
  const [creating, open] = useState(retrying);
  const [options, set] = useState(draft);
  const update = (patch: Partial<CreateRoom>) => set(draft = { ...options, ...patch });
  const [password, secret] = useState("");
  const [answer, enter] = useState("");
  const [link, change] = useState(pending ?? "");
  const invite = parseInvitation(link);
  const [selected, select] = useState<Card>();
  const [tab, switchTab] = useState<Tab>("Активные");
  const [stars, saveStars] = useState<Bookmark[]>([]);
  const [recent, saveRecent] = useState<Bookmark[]>([]);
  const [cards, show] = useState<Card[]>([]);
  const [status, say] = useState("");
  const [error, fail] = useState("");
  const [after, page] = useState("");
  const [refresh, reload] = useState(0);
  const [looking, search] = useState(false);
  const [busy, wait] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const saved = tab === "Избранные" ? stars : tab === "Недавние" ? recent : null;
  const visible = options.access !== "hidden";
  const protectedRoom = options.access === "password";
  const code = link.trim().toUpperCase();
  const needsPass = selected?.locked || invite?.link.includes("#p.");
  const retry = () => reload(n => n + 1);

  useEffect(() => {
    void storage.getStorageValue(favourites).then(v => saveStars(v ?? []));
    void storage.getStorageValue("sync/recent").then(v => saveRecent(v ?? []));
  }, []);
  useEffect(() => {
    if (pending) { change(pending); select(undefined); enter(""); open(false); }
  }, [pending]);
  useEffect(() => {
    if (pending) return;
    let cancelled = false, running = false;
    async function load() {
      if (running || document.hidden) return;
      running = true;
      wait(true);
      say("Загружаем комнаты…");
      const wake = window.setTimeout(() => { if (!cancelled) say("Ждём ответ. Возможно, сервис просыпается…"); }, 2500);
      try {
        const result = saved?.length === 0 ? { rooms: [] } : await storage.sync.browse(saved?.map(b => b.id) ?? after);
        if (cancelled) return;
        show(result.rooms ?? []);
        say(result.error ?? (result.rooms?.length ? "" : saved ? "Нет доступных комнат" : "Пока нет открытых комнат"));
      } catch {
        if (!cancelled) { show([]); say("Каталог недоступен. Повторите попытку."); }
      } finally {
        window.clearTimeout(wake);
        running = false;
        if (!cancelled) wait(false);
      }
    }
    void load();
    const timer = window.setInterval(load, 60000);
    document.addEventListener("visibilitychange", load);
    return () => { cancelled = true; window.clearInterval(timer); document.removeEventListener("visibilitychange", load); };
  }, [tab, saved, after, refresh, pending]);

  function store(items: Bookmark[], favourite: boolean) {
    (favourite ? saveStars : saveRecent)(items);
    storage.setStorageValue(favourite ? favourites : "sync/recent", items);
  }
  function toggle({ id, title }: Bookmark) {
    store(stars.some(s => s.id === id) ? stars.filter(s => s.id !== id) : [{ id, title }, ...stars].slice(0, 20), true);
  }
  function join(card: Card) {
    fail("");
    if (!card.locked) return start(card, "");
    select(card);
    change("");
    enter("");
    requestAnimationFrame(() => input.current?.focus());
  }
  async function submit() {
    if (selected) return start(selected, answer);
    if (invite) return start(invite.link, answer);
    search(true);
    try {
      const result = await storage.sync.browse(code);
      const card = result.rooms?.[0];
      if (card) join(card);
      else fail(result.error ?? "Код не найден или срок действия истёк.");
    } catch { fail("Не удалось проверить код."); } finally { search(false); }
  }

  return <div className="flex min-w-0 flex-col gap-3 text-[13px] leading-snug">
    {!pending && <>
      <Button size="lg" aria-expanded={creating} onClick={() => open(!creating)}><Plus /> {retrying ? "Повторить создание" : "Создать комнату"}</Button>
      {creating && <div className="flex min-w-0 flex-col gap-3 rounded-lg bg-surface-2 p-3">
        <label>Название<Input value={options.title} maxLength={48} onChange={e => update({ title: e.target.value })} /></label>
        <label>Участники вместе с вами (2–20)<Input type="number" min={2} max={20} value={options.capacity || ""}
          onChange={e => update({ capacity: Number(e.target.value) })} /></label>
        <label>Управление<select className="mt-1 block w-full rounded-md bg-surface-4 p-2" value={Number(options.control)}
          onChange={e => update({ control: e.target.value === "1" })}><option value="0">Все</option><option value="1">Только ведущий</option></select></label>
        <label>Подключение<select className="mt-1 block w-full rounded-md bg-surface-4 p-2" value={options.provider}
          onChange={e => e.target.value === "lan" ? manual() : update({ provider: e.target.value as CreateRoom["provider"] })}>
          <option value="auto">Авто · Cloudflare</option><option disabled>Tuna · нужен личный вход и проверка</option>
          <option value="cloudflare">Cloudflare</option><option value="lan">Свой сервер или локальная сеть</option></select></label>
        <label>Доступ<select className="mt-1 block w-full rounded-md bg-surface-4 p-2" value={options.access}
          onChange={e => { secret(""); update({ access: e.target.value as CreateRoom["access"], presenter: false, track: false }); }}>
          <option value="hidden">Скрытая по приглашению</option><option value="public">Публичная</option><option value="password">Видимая с паролем</option></select></label>
        {protectedRoom && <Input type="password" autoComplete="new-password" maxLength={64} aria-label="Пароль комнаты"
          placeholder="Пароль от 8 символов" value={password} onChange={e => secret(e.target.value)} />}
        <p className="text-muted-foreground">{visible ? "Все увидят название, заполненность, доступ и адрес туннеля. Публикация после проверки соединения." :
          "Без каталога. Войти сможет любой со ссылкой."} Cloudflare · бета. При выходе комната закроется.</p>
        {visible && <>
          <label><input type="checkbox" checked={options.presenter} onChange={e => update({ presenter: e.target.checked })} /> Показывать моё имя</label>
          <label><input type="checkbox" checked={options.track} onChange={e => update({ track: e.target.checked })} /> Показывать название трека</label>
        </>}
        <Button disabled={!loaded || !options.title.trim() || !Number.isInteger(options.capacity) || options.capacity < 2 || options.capacity > 20 ||
          protectedRoom && password.trim().length < 8} onClick={() => start({ ...options, title: options.title.trim() }, password)}>
          {visible ? "Создать и опубликовать" : "Создать скрытую"}
        </Button>
      </div>}
      <div className="flex flex-wrap items-center gap-1">
        {(["Активные", "Избранные", "Недавние"] as const).map(t => <button key={t} className={tab === t ? "text-brand font-semibold" : "text-muted-foreground"}
          onClick={() => { switchTab(t); page(""); show([]); }}>{t}</button>)}
        <Button title="Обновить" aria-label="Обновить комнаты" size="icon-sm" variant="ghost" disabled={busy} onClick={retry}><RefreshCw className={busy ? "animate-spin" : ""} /></Button>
      </div>
      {status && <p role="status" className="text-muted-foreground">{status}</p>}
      <div className="flex max-h-72 flex-col gap-2 overflow-y-auto">
      {(saved ?? cards).map(item => {
        const card = cards.find(c => c.id === item.id);
        const starred = stars.some(s => s.id === item.id);
        return <div key={item.id} className="flex flex-col gap-1 rounded-md border border-surface-5 bg-surface-2 p-2.5">
          <div className="flex items-center gap-2">
            {card?.locked && <LockKeyhole aria-label="С паролем" className="size-4 shrink-0" />}
            <strong className="min-w-0 flex-1 break-all">{item.title}</strong>
            {card && <span>{card.people}/{card.capacity}</span>}
            <Button size="icon-sm" variant="ghost" aria-label={starred ? "Убрать из избранных" : "В избранные"} onClick={() => toggle(item)}>
              <Star className={starred ? "fill-brand text-brand" : ""} /></Button>
            {tab === "Недавние" && <Button size="icon-sm" variant="ghost" aria-label="Удалить" onClick={() => store(recent.filter(r => r.id !== item.id), false)}><X /></Button>}
          </div>
          {card ? <>
            <span className="break-all text-muted-foreground">{[card.presenter, card.track].filter(Boolean).join(" · ")}</span>
            <Button size="sm" variant="secondary" disabled={!loaded || card.people >= card.capacity} onClick={() => join(card)}>
              {card.people >= card.capacity ? "Мест нет" : "Войти"}</Button>
          </> : <span>{busy || status && status !== "Нет доступных комнат" ? "Статус неизвестен" : "Завершена"}</span>}
        </div>;
      })}
      </div>
      {saved && saved.length > 0 && <Button variant="ghost" onClick={() => store([], tab === "Избранные")}>Очистить</Button>}
      {!saved && after && <Button variant="ghost" onClick={() => page("")}>К началу</Button>}
      {!saved && cards.length === 20 && <Button variant="ghost" onClick={() => page(cards.at(-1)!.id)}>Дальше</Button>}
    </>}
    <form className="flex flex-col gap-2" onSubmit={e => { e.preventDefault(); void submit(); }}>
      {selected ? <strong className="break-all">{selected.title}</strong> : <label>Войти по ссылке или коду
        <Input autoComplete="off" spellCheck={false} value={link} disabled={looking} placeholder="Ссылка или 8 символов" onChange={e => {
          change(e.target.value); enter(""); fail(""); if (pending) clear();
        }} /></label>}
      {needsPass && <><p className="text-muted-foreground break-all">Только отдельный пароль комнаты. Его получит ведущий · {selected?.host ?? new URL(invite!.link).hostname}</p>
        <Input ref={input} type="password" autoComplete="off" maxLength={64} aria-label="Пароль для входа" value={answer} onChange={e => enter(e.target.value)} /></>}
      {error && <p role="alert">{error}</p>}
      <Button type="submit" variant="secondary" disabled={looking || !loaded || (needsPass ? !answer.trim() : !invite && !/^[A-F0-9]{8}$/.test(code))}>Войти</Button>
      {(link || selected) && <Button type="button" variant="ghost" onClick={() => { change(""); clear(); select(undefined); enter(""); fail(""); }}>Отмена</Button>}
    </form>
  </div>;
}
