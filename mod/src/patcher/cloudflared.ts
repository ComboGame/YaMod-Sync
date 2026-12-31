import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const version = "2026.12.2";
const digest = "6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264";
const url = `https://github.com/cloudflare/cloudflared/releases/download/${version}/cloudflared-windows-amd64.exe`;

export async function bundleCloudflared(cacheDir: string, assetsDir: string) {
  const file = path.join(cacheDir, `cloudflared-${version}.exe`);
  const valid = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex") === digest;
  let bytes = fs.existsSync(file) ? fs.readFileSync(file) : Buffer.alloc(0);
  if (!valid(bytes)) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`cloudflared: HTTP ${response.status}`);
    bytes = Buffer.from(await response.arrayBuffer());
    if (!valid(bytes)) throw new Error("Не совпала SHA-256 cloudflared");
    fs.writeFileSync(file, bytes);
  }
  fs.writeFileSync(path.join(assetsDir, "cloudflared.exe"), bytes);
  // Don't inherit a named tunnel or ingress rules from the user's default config.
  fs.writeFileSync(path.join(assetsDir, "quick-tunnel.yml"), "{}\n");
}
