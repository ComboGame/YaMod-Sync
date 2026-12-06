import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

type DownloadAsset = { browser_download_url: string; size: number };
type Request = (url: string, init: RequestInit) => Promise<Response>;
const DOWNLOAD_ATTEMPTS = 3;
const IDLE_TIMEOUT_MS = 30_000;

async function fileSize(path: string): Promise<number> {
  try {
    return (await stat(path)).size;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return 0;
  }
}

async function transfer(asset: DownloadAsset, target: string, offset: number, progress: (fraction: number) => void, request: Request) {
  const abort = new AbortController();
  let timeout: ReturnType<typeof setTimeout>;
  function resetTimeout() {
    clearTimeout(timeout);
    timeout = setTimeout(() => abort.abort(new Error("истекло время ожидания данных")), IDLE_TIMEOUT_MS);
  }
  resetTimeout();
  try {
    const response = await request(asset.browser_download_url, {
      headers: offset ? { Range: `bytes=${offset}-` } : {},
      signal: abort.signal,
      credentials: "omit",
      cache: "no-store",
    });
    const body = response.body as (ReadableStream<Uint8Array> & AsyncIterable<Uint8Array>) | null;
    if ((response.status !== 200 && response.status !== 206) || !body) {
      void body?.cancel().catch(() => {});
      throw new Error(`GitHub ответил HTTP ${response.status}`);
    }

    let received = response.status === 206 ? offset : 0;
    let end = asset.size - 1;
    if (response.status === 206) {
      const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get("content-range") ?? "");
      end = Number(range?.[2]);
      if (!range || Number(range[1]) !== offset || end < offset || end >= asset.size || Number(range[3]) !== asset.size) {
        void body.cancel().catch(() => {});
        throw new Error("неверный Content-Range при продолжении загрузки");
      }
    }

    let reported = received;
    progress(received / asset.size);
    async function* chunks() {
      for await (const chunk of body!) {
        resetTimeout();
        received += chunk.byteLength;
        if (received > end + 1) throw new Error("сервер прислал лишние данные установщика");
        if (received - reported >= asset.size / 100) {
          reported = received;
          progress(received / asset.size);
        }
        yield chunk;
      }
    }
    await pipeline(Readable.from(chunks()), createWriteStream(target, { flags: received ? "a" : "w" }));
    if (received !== end + 1) throw new Error("соединение оборвалось до конца файла");
  } catch (error) {
    throw abort.signal.aborted ? abort.signal.reason : error;
  } finally {
    clearTimeout(timeout!);
  }
}

export async function downloadInstaller(
  asset: DownloadAsset, target: string, expectedSha256: string, progress: (fraction: number) => void, request: Request,
) {
  if (!Number.isSafeInteger(asset.size) || asset.size <= 0) throw new Error("неверный размер установщика в релизе");
  let received = await fileSize(target);
  let failure: unknown;
  for (let attempt = 0; attempt < DOWNLOAD_ATTEMPTS && received < asset.size; attempt++) {
    try {
      await transfer(asset, target, received, progress, request);
    } catch (error) {
      failure = error;
    }
    received = await fileSize(target);
  }
  if (received !== asset.size) {
    const detail = failure instanceof Error ? failure.message : "неполный файл";
    throw new Error(`Не удалось скачать установщик. ${detail}`);
  }
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(target)) hash.update(chunk);
  if (hash.digest("hex") !== expectedSha256) {
    throw new Error("контрольная сумма установщика не совпала с релизом");
  }
  progress(1);
}
