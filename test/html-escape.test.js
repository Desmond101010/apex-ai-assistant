import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { escapeHtml } from "../public/assets/html-escape.js";

const appSource = fs.readFileSync(new URL("../public/assets/app.js", import.meta.url), "utf8");

test("renderer escapes malicious record IDs before interpolating them into HTML attributes", () => {
  for (const id of [
    'task" autofocus onfocus="alert(1)',
    "note'><img src=x onerror=alert(1)>",
    'reminder"><svg/onload=alert(1)>'
  ]) {
    const escaped = escapeHtml(id);
    assert.doesNotMatch(escaped, /["'<>]/);
    const attribute = `<button data-record-id="${escaped}">`;
    assert.match(attribute, /^<button data-record-id="[^"]*">$/);
    assert.doesNotMatch(attribute, /"\s+(?:autofocus|onfocus|onerror|onload)\b/i);
    assert.doesNotMatch(attribute, /<img|<svg/i);
  }

  assert.ok(appSource.includes('data-toggle-task="${escapeHtml(task.id)}"'));
  assert.ok(appSource.includes('data-del-task="${escapeHtml(task.id)}"'));
  assert.ok(appSource.includes('data-del-note="${escapeHtml(note.id)}"'));
  assert.ok(appSource.includes('data-toggle-rem="${escapeHtml(reminder.id)}"'));
  assert.ok(appSource.includes('data-del-rem="${escapeHtml(reminder.id)}"'));
});

test("HTML escaping leaves normal record identifiers and text readable", () => {
  assert.equal(escapeHtml("tsk_123-safe"), "tsk_123-safe");
  assert.equal(escapeHtml("5 > 3 & 2 < 4"), "5 &gt; 3 &amp; 2 &lt; 4");
});
