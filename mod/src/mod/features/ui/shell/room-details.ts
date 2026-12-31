/** Исключаем пароль, пользовательские данные и параметры подключения из приглашения. */
export function roomDetails(address: string | null, name: string | null): string {
  if (!address || !name) return "";
  try {
    const url = new URL(address);
    if (!["ws:", "wss:"].includes(url.protocol) || !url.host || url.username || url.password || url.search || url.hash) return "";
    return `Сервер: ${url.origin}${url.pathname === "/" ? "" : url.pathname}\nКомната: ${name}`;
  } catch {
    return "";
  }
}
