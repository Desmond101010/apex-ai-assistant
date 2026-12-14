function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>\"]/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;"
  })[char]);
}

export function safeKnowledgeSourceUrl(value) {
  if (typeof value !== "string") return null;
  const candidate = value.trim();
  if (!/^https?:\/\//i.test(candidate)) return null;

  try {
    const parsed = new URL(candidate);
    if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export function renderKnowledgeSource(value) {
  const label = String(value ?? "").trim();
  const href = safeKnowledgeSourceUrl(label);
  if (!href) return `<span>${escapeHtml(label)}</span>`;

  let display = label;
  try {
    display = new URL(href).hostname.replace(/^www\./i, "");
  } catch {
    // safeKnowledgeSourceUrl already validated the URL; retain escaped label if parsing differs.
  }
  return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(display)}</a>`;
}
