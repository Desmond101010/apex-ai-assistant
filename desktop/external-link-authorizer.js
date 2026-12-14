import { safeExternalUrl } from "./security-policy.js";

export function createExternalLinkAuthorizer({ confirm, openExternal, isValid = () => true, now = Date.now, cooldownMs = 1000 }) {
  let pending = false;
  let lastPromptAt = -Infinity;
  let generation = 0;
  const authorize = async (candidate, context) => {
    const safeUrl = safeExternalUrl(candidate);
    const currentTime = now();
    if (!safeUrl || pending || currentTime - lastPromptAt < cooldownMs || !isValid(context)) return false;
    pending = true;
    lastPromptAt = currentTime;
    const requestGeneration = generation;
    try {
      if (await confirm(safeUrl, context) !== true || requestGeneration !== generation || !isValid(context)) return false;
      await openExternal(safeUrl);
      return true;
    } catch {
      return false;
    } finally {
      pending = false;
    }
  };
  authorize.invalidate = () => { generation += 1; };
  return authorize;
}
