function apiHeaders(apiKey, extra = {}) {
  return {
    ...extra,
    ...(typeof apiKey === "string" && apiKey.trim() ? { "X-API-Key": apiKey } : {})
  };
}

export async function fetchDueReminders({ serverUrl, apiKey, fetchImpl = globalThis.fetch }) {
  const response = await fetchImpl(`${serverUrl}/api/reminders/due`, {
    headers: apiHeaders(apiKey)
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message || "Could not load due reminders.");
  return body.data ?? [];
}

export async function markReminderNotified({ serverUrl, apiKey, reminderId, fetchImpl = globalThis.fetch }) {
  const response = await fetchImpl(`${serverUrl}/api/reminders/${encodeURIComponent(reminderId)}/notify`, {
    method: "POST",
    headers: apiHeaders(apiKey, { "Content-Type": "application/json" }),
    body: "{}"
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error?.message || "Could not mark reminder as notified.");
  }
  return response.json();
}
