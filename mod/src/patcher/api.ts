import { createHash } from "node:crypto";
import axios from "axios";
import type { AppBuild } from "~/types/AppBuild";

const UPDATE_DOMAIN = "https://music-desktop-application.s3.yandex.net";

function matchesBuild(build: AppBuild, data: Uint8Array): boolean {
  return data.byteLength === build.size && createHash("sha512").update(data).digest("base64") === build.hash;
}

export async function verifyCachedBuild(build: AppBuild, filePath: string): Promise<boolean> {
  const file = Bun.file(filePath);
  return await file.exists() && file.size === build.size && matchesBuild(build, new Uint8Array(await file.arrayBuffer()));
}

export async function downloadBuild(build: AppBuild, filePath: string): Promise<void> {
  const url = `${UPDATE_DOMAIN}/stable/${build.path}`;
  const response = await axios.get<ArrayBuffer>(url, { responseType: "arraybuffer" });
  if (!matchesBuild(build, new Uint8Array(response.data))) {
    throw new Error(`размер или SHA-512 установщика Яндекс Музыки ${build.version} не совпадает (${url})`);
  }
  await Bun.write(filePath, response.data);
}
