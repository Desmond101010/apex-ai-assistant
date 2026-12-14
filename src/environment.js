import fs from "node:fs";
import { fileURLToPath } from "node:url";

export function resolveProjectEnvPath(moduleUrl) {
  return fileURLToPath(new URL("../.env", moduleUrl));
}

export function loadEnvFile(filePath, environment = process.env, fsImpl = fs) {
  if (!fsImpl.existsSync(filePath)) return { status: "missing", loadedCount: 0 };

  const lines = fsImpl.readFileSync(filePath, "utf8").split(/\r?\n/);
  let loadedCount = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const equalsIndex = trimmed.indexOf("=");
    if (equalsIndex === -1) continue;

    const key = trimmed.slice(0, equalsIndex).trim();
    const value = trimmed.slice(equalsIndex + 1).trim().replace(/^['"]|['"]$/g, "");
    const existingValue = environment[key];
    if (key && value && (existingValue === undefined || String(existingValue).trim() === "")) {
      environment[key] = value;
      loadedCount += 1;
    }
  }
  return { status: "loaded", loadedCount };
}
