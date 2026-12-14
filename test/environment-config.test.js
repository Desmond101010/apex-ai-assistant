import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { loadEnvFile, resolveProjectEnvPath } from "../src/environment.js";

function temporaryProject(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "apex-env-config-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, moduleUrl: pathToFileURL(path.join(root, "src", "server.js")) };
}

test("environment file path is anchored to the importing project, not process cwd", (t) => {
  const { root, moduleUrl } = temporaryProject(t);
  assert.equal(resolveProjectEnvPath(moduleUrl), path.join(root, ".env"));
});

test("missing environment file is tolerated without adding credentials", (t) => {
  const { root } = temporaryProject(t);
  const environment = {};
  assert.deepEqual(loadEnvFile(path.join(root, ".env"), environment), { status: "missing", loadedCount: 0 });
  assert.deepEqual(environment, {});
});

test("valid environment values load from the project file", (t) => {
  const { root } = temporaryProject(t);
  const file = path.join(root, ".env");
  fs.writeFileSync(file, "API_KEY=synthetic-file-key\nOPENAI_MODEL=synthetic-model\n", "utf8");
  const environment = {};
  assert.deepEqual(loadEnvFile(file, environment), { status: "loaded", loadedCount: 2 });
  assert.deepEqual(environment, { API_KEY: "synthetic-file-key", OPENAI_MODEL: "synthetic-model" });
});

test("non-empty process environment values override file values while blank values do not", (t) => {
  const { root } = temporaryProject(t);
  const file = path.join(root, ".env");
  fs.writeFileSync(file, "API_KEY=synthetic-file-key\nOTHER_KEY=file-value\n", "utf8");
  const environment = { API_KEY: "synthetic-process-key", OTHER_KEY: "   " };
  loadEnvFile(file, environment);
  assert.deepEqual(environment, { API_KEY: "synthetic-process-key", OTHER_KEY: "file-value" });

  const blankApiKeyEnvironment = { API_KEY: "   " };
  loadEnvFile(file, blankApiKeyEnvironment);
  assert.deepEqual(blankApiKeyEnvironment, { API_KEY: "synthetic-file-key", OTHER_KEY: "file-value" });
});
