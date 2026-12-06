import { app, protocol } from "electron";
import { ARTIST_AUDIO_ORIGIN, ARTIST_AUDIO_SCHEME, artistAudio } from "../features/uncensored-audio/artist-audio";

export function setupArtistAudio() {
  void app.whenReady().then(() => protocol.handle(ARTIST_AUDIO_SCHEME, async (request) => {
    const url = new URL(request.url);
    const id = `${url.protocol}//${url.host}` === ARTIST_AUDIO_ORIGIN && !url.search ? url.pathname.slice(1) : "";
    const source = artistAudio.get(id);
    if (!source || (request.method !== "GET" && request.method !== "HEAD")) return new Response(null, { status: 404 });

    const range = request.headers.get("range");
    if (range && !/^bytes=\d*-\d*$/.test(range)) return new Response(null, { status: 416 });
    // The publisher's downloads reject browser subresource requests. Stream the
    // fixed MP3 files in the main process, preserving byte ranges for seeking.
    try {
      const upstream = await fetch(source, {
        method: request.method, headers: range ? { Range: range } : undefined,
        redirect: "error", signal: AbortSignal.any([request.signal, AbortSignal.timeout(60_000)]),
      });
      if (!upstream.ok || !/^audio\/mpeg\b/i.test(upstream.headers.get("content-type") ?? "")) {
        await upstream.body?.cancel();
        return new Response(null, { status: upstream.status === 416 ? 416 : 502 });
      }
      const headers = new Headers({
        "content-type": "audio/mpeg", "access-control-allow-origin": "music-application://desktop",
      });
      for (const name of ["accept-ranges", "content-length", "content-range"]) {
        const value = upstream.headers.get(name);
        if (value) headers.set(name, value);
      }
      return new Response(upstream.body, { status: upstream.status, headers });
    } catch {
      return new Response(null, { status: 502 });
    }
  }));
}
