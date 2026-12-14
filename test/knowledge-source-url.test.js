import assert from "node:assert/strict";
import { test } from "node:test";
import { renderKnowledgeSource, safeKnowledgeSourceUrl } from "../public/assets/knowledge-source-url.js";

test("knowledge sources allow absolute HTTP and HTTPS URLs", () => {
  assert.equal(safeKnowledgeSourceUrl("https://example.com/path?q=1"), "https://example.com/path?q=1");
  assert.equal(safeKnowledgeSourceUrl("http://example.org"), "http://example.org/");
  assert.match(renderKnowledgeSource("https://www.example.com/article"), /<a href="https:\/\/www\.example\.com\/article"/);
  assert.match(renderKnowledgeSource("https://www.example.com/article"), />example\.com<\/a>/);
});

test("knowledge sources reject dangerous and unsupported schemes", () => {
  for (const value of [
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///C:/secret.txt",
    "vbscript:msgbox(1)",
    "ftp://example.com/file",
    "mailto:user@example.com"
  ]) {
    assert.equal(safeKnowledgeSourceUrl(value), null, value);
    assert.doesNotMatch(renderKnowledgeSource(value), /<a\s/i, value);
  }
});

test("knowledge sources reject malformed, encoded, and whitespace-obfuscated schemes", () => {
  for (const value of [
    "https://",
    "https://exa mple.com",
    "https%3A%2F%2Fexample.com",
    "%6aavascript%3Aalert(1)",
    "java script:alert(1)",
    "java\nscript:alert(1)",
    "h t t p s://example.com",
    "//example.com/path"
  ]) {
    assert.equal(safeKnowledgeSourceUrl(value), null, JSON.stringify(value));
    assert.doesNotMatch(renderKnowledgeSource(value), /<a\s/i, JSON.stringify(value));
  }
});

test("stored unsafe sources remain non-clickable at render time", () => {
  const legacyRecord = { source: "javascript:alert(document.domain)" };
  const html = renderKnowledgeSource(legacyRecord.source);
  assert.doesNotMatch(html, /<a\s/i);
  assert.match(html, /^<span>javascript:alert\(document\.domain\)<\/span>$/);
});

test("source labels and URL values cannot inject HTML attributes or elements", () => {
  const maliciousLabel = "<img src=x onerror=alert(1)>";
  const labelHtml = renderKnowledgeSource(maliciousLabel);
  assert.doesNotMatch(labelHtml, /<img/i);
  assert.match(labelHtml, /&lt;img/);

  const maliciousUrl = 'https://example.com/" onmouseover="alert(1)';
  const urlHtml = renderKnowledgeSource(maliciousUrl);
  assert.match(urlHtml, /^<a href="https:\/\/example\.com\//);
  assert.doesNotMatch(urlHtml, /"\s+onmouseover=/i);
  assert.match(urlHtml, /%22%20onmouseover=%22/);
});
