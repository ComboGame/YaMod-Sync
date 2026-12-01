import { APP_BUILD } from "~/types/AppBuild";
import { processBuild } from "./patcher";

const dev = process.argv.includes("--dev");

try {
  await processBuild(APP_BUILD, { dev });
} catch (error) {
  console.error(`❌ ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
