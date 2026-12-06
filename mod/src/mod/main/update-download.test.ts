import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { downloadInstaller } from "./update-download";

const contents = new TextEncoder().encode("a Windows setup file");
const digest = createHash("sha256").update(contents).digest("hex");
const asset = { browser_download_url: "https://example.com/setup.exe", size: contents.length };

function interrupted() {
  let first = true;
  return new Response(new ReadableStream({
    async pull(controller) {
      if (first) {
        first = false;
        controller.enqueue(contents.subarray(0, 5));
      } else {
        await new Promise(resolve => setTimeout(resolve, 10));
        controller.error(new Error("ECONNRESET"));
      }
    },
  }));
}

async function withTarget(run: (target: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "ymsync-download-test-"));
  try {
    await run(join(dir, "setup.exe"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("resumes an interrupted transfer at the last byte written and verifies its SHA-256", async () => {
  await withTarget(async (target) => {
    const ranges: (string | null)[] = [];
    await downloadInstaller(asset, target, digest, () => {}, async (_url, init) => {
      const range = new Headers(init.headers).get("range");
      ranges.push(range);
      if (ranges.length === 1) return interrupted();
      return new Response(contents.slice(5), { status: 206, headers: {
        "Content-Range": `bytes 5-${contents.length - 1}/${contents.length}`,
      }});
    });
    expect(ranges).toEqual([null, "bytes=5-"]);
    expect(await readFile(target)).toEqual(Buffer.from(contents));
  });
});

test("starts from byte zero if the server responds to a range request with the whole file", async () => {
  await withTarget(async (target) => {
    let attempts = 0;
    await downloadInstaller(asset, target, digest, () => {}, async () => (
      ++attempts === 1 ? interrupted() : new Response(contents)
    ));
    expect(attempts).toBe(2);
    expect(await readFile(target)).toEqual(Buffer.from(contents));
  });
});

test("rejects a completed file when its checksum does not match the release", async () => {
  await withTarget(async (target) => {
    await expect(downloadInstaller(asset, target, "a".repeat(64), () => {}, async () => new Response(contents)))
      .rejects.toThrow("контрольная сумма");
  });
});

test("rejects a resumed response for a different byte offset", async () => {
  await withTarget(async (target) => {
    const body = contents.slice(4);
    const wrongResponse = () => new Response(body, {
      status: 206, headers: { "Content-Range": `bytes 4-${contents.length - 1}/${contents.length}` },
    });
    let attempts = 0;
    await expect(downloadInstaller(asset, target, digest, () => {}, async () => (
      ++attempts === 1 ? interrupted() : wrongResponse()
    ))).rejects.toThrow("Content-Range");
    expect(await readFile(target)).toEqual(Buffer.from(contents.subarray(0, 5)));
  });
});
