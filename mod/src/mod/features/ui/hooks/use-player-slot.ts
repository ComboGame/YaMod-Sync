import { useEffect, useState } from "react";

// Клиент пересоздаёт меню при открытии и панель волны при навигации.
export function usePlayerSlot(selector: string, id: string, after = false) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const slot = document.createElement("div");
    slot.id = id;
    const place = () => {
      if (slot.isConnected) return;
      const target = document.querySelector(selector);
      if (target) {
        if (after) target.after(slot);
        else target.append(slot);
      }
      setHost(target ? slot : null);
    };
    place();
    const observer = new MutationObserver(place);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      slot.remove();
    };
  }, [selector, id, after]);
  return host;
}
