import fs from "node:fs";
import path from "node:path";

const denied = (code, message) => ({ ok: false, statusCode: 403, code, message });
const inside = (root, target) => {
  const relative = path.relative(root, target);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

// All filesystem entry points share this policy. Links are rejected even when
// they currently point inside the project, so aliases cannot evade protection.
export function createFilesystemPolicy(root, { blockedDirs = [] } = {}) {
  const canonicalRoot = fs.realpathSync(root);
  const blocked = new Set([...blockedDirs, ".git", ".aws", ".ssh", ".codex", ".agents"].map((name) => name.toLowerCase()));
  function resolve(value) {
    if (typeof value !== "string" || !value.trim() || /[\0\r\n]/.test(value)) return denied("invalid_project_path", "A valid project path is required.");
    const input = value.trim().replace(/^["']|["']$/g, "");
    if (/^(?:\\\\|\/\/)|^[a-z]:(?![\\/])/i.test(input)) return denied("invalid_project_path", "Network, device and drive-relative paths are not supported.");
    const lexical = path.resolve(root, input);
    if (!inside(root, lexical)) return denied("outside_project", "The path must stay inside the APEX project.");
    const relative = path.relative(root, lexical);
    const parts = relative ? relative.split(path.sep) : [];
    if (parts.some((part) => /[:<>"|?*]|[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
      return denied("invalid_project_path", "Ambiguous filenames, device names and alternate data streams are not supported.");
    }
    if (parts.some((part) => blocked.has(part.toLowerCase()) || (/^\.env(?:\.|$)/i.test(part) && part.toLowerCase() !== ".env.example"))) {
      return denied("blocked_project_path", "That project path is protected.");
    }
    let current = canonicalRoot;
    try {
      for (let index = 0; index < parts.length; index++) {
        current = path.join(current, parts[index]);
        let stat;
        try { stat = fs.lstatSync(current); }
        catch (error) {
          if (error.code === "ENOENT") {
            current = path.join(current, ...parts.slice(index + 1));
            break;
          }
          throw error;
        }
        if (stat.isSymbolicLink()) return denied("linked_project_path", "Symlinks and junctions are not permitted for project file actions.");
        if (!stat.isFile() && !stat.isDirectory()) return denied("special_project_path", "Only regular project files and folders are permitted.");
        if (stat.isFile() && stat.nlink > 1) return denied("linked_project_path", "Hard-linked files are not permitted for project file actions.");
        current = fs.realpathSync(current);
        if (!inside(canonicalRoot, current)) return denied("outside_project", "The resolved path leaves the APEX project.");
      }
    } catch {
      return denied("unverifiable_project_path", "The project path could not be verified safely.");
    }
    if (!inside(canonicalRoot, current)) return denied("outside_project", "The resolved path leaves the APEX project.");
    return { ok: true, absolutePath: current, relativePath: path.relative(canonicalRoot, current) };
  }
  function sensitive(value) {
    const result = resolve(value);
    if (!result.ok) return true;
    const name = result.relativePath.replace(/\\/g, "/").toLowerCase();
    return ["package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", ".env.example"].includes(name) ||
      /^(?:src|public|desktop|scripts)(?:\/|$)/.test(name);
  }
  function document(value) {
    const result = resolve(value);
    if (!result.ok) return result;
    // Code and markup are opened as text, never through their executable OS association.
    if (![".txt", ".md", ".json", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".css", ".html", ".csv", ".yaml", ".yml", ".toml", ".example"].includes(path.extname(result.absolutePath).toLowerCase())) {
      return denied("executable_or_unsupported_file", "This file type cannot be opened as a document. Launch applications through their approved application targets.");
    }
    return result;
  }
  return { resolve, sensitive, document };
}
