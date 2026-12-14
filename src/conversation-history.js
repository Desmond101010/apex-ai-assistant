// Conversation retrieval only. This module neither learns nor writes memory.
const DAY = 86_400_000;
export const SESSION_GAP_MS = 45 * 60_000;
const SUMMARY_TURNS = 12;
const EXCERPT_CHARS = 400;

export function validatedTimeZone(value) {
  if (typeof value !== "string" || !value.trim() || /^[+-]/.test(value)) throw new RangeError("An IANA timezone is required");
  return new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone;
}

function calendarFormatter(timeZone) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone, calendar: "iso8601", numberingSystem: "latn",
    year: "numeric", month: "2-digit", day: "2-digit"
  });
}

function calendarDay(formatter, instant) {
  const parts = Object.fromEntries(formatter.formatToParts(instant).map(({ type, value }) => [type, value]));
  return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
}

// Find the first instant of a local date, including dates whose midnight is
// skipped by DST. Never assume every local calendar day is 24 elapsed hours.
function startOfCalendarDay(formatter, day) {
  let low = day - 36 * 3_600_000;
  let high = day + 36 * 3_600_000;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (calendarDay(formatter, middle) < day) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function conversationPeriodRange(period, referenceDate, timeZone) {
  const now = referenceDate.getTime();
  const formatter = calendarFormatter(timeZone);
  const today = calendarDay(formatter, now);
  let first = today;
  let next = today + DAY;
  const daysAgo = String(period).match(/^(\d+|two) days ago$/i);
  if (daysAgo) {
    const count = daysAgo[1] === "two" ? 2 : Number(daysAgo[1]);
    if (!Number.isSafeInteger(count) || count > 365_000) throw new RangeError("Requested day is out of range");
    first -= count * DAY;
    next = first + DAY;
  } else if (["yesterday", "last night"].includes(period)) {
    first -= DAY;
    next = today;
  } else if (["last week", "previous week"].includes(period)) {
    const monday = today - ((new Date(today).getUTCDay() + 6) % 7) * DAY;
    first = monday - 7 * DAY;
    next = monday;
  } else if (!["today", "earlier", "earlier today"].includes(period)) {
    return { start: new Date(now - 36 * 3_600_000), end: new Date(now + 1) };
  }
  return {
    start: new Date(startOfCalendarDay(formatter, first)),
    end: new Date(Math.min(startOfCalendarDay(formatter, next), now + 1))
  };
}

export function historicalTimestamp(value) {
  // Offset-free timestamps have no reliable timezone. Do not silently interpret
  // them using the current computer's timezone or rewrite stored records.
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return NaN;
  const [year, month, day, hour, minute, second] = value.match(/\d+/g).slice(0, 6).map(Number);
  if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate() ||
      hour > 23 || minute > 59 || second > 59) return NaN;
  return Date.parse(value);
}

export function orderedHistory(messages, referenceDate) {
  const conversational = messages.filter((message) => ["user", "assistant"].includes(message.role));
  let invalidDateMessages = 0;
  let futureTimestampMessages = 0;
  const valid = [];
  for (const [index, message] of conversational.entries()) {
    const created = historicalTimestamp(message.createdAt);
    if (!Number.isFinite(created)) invalidDateMessages += 1;
    else if (created > referenceDate.getTime()) futureTimestampMessages += 1;
    else valid.push({ message, created, index });
  }
  valid.sort((a, b) => a.created - b.created || a.index - b.index);
  return { valid, invalidDateMessages, futureTimestampMessages, conversationalMessages: conversational.length };
}

export function conversationHistoryForPeriod(messages, period, referenceDate, timeZone) {
  const { start, end } = conversationPeriodRange(period, referenceDate, timeZone);
  const history = orderedHistory(messages, referenceDate);
  const matched = history.valid.filter(({ created }) => created >= start.getTime() && created < end.getTime());
  return {
    messages: matched.map(({ message }) => message),
    trace: {
      period, timeZone, weekStartsOn: "Monday", rangeStartAt: start.toISOString(), rangeEndAt: end.toISOString(),
      totalMessages: messages.length, conversationalMessages: history.conversationalMessages,
      matchedMessages: matched.length, matchedUserMessages: matched.filter(({ message }) => message.role === "user").length,
      invalidDateMessages: history.invalidDateMessages, futureTimestampMessages: history.futureTimestampMessages,
      outsideRangeMessages: history.valid.length - matched.length + history.futureTimestampMessages,
      earliestMessageAt: history.valid.length ? new Date(history.valid[0].created).toISOString() : null,
      latestMessageAt: history.valid.length ? new Date(history.valid.at(-1).created).toISOString() : null
    }
  };
}

export function conversationHistorySessions(messages, referenceDate) {
  const history = orderedHistory(messages, referenceDate);
  const items = [];
  for (const { message, created } of history.valid) {
    const previous = items.at(-1);
    if (!previous || created - previous.endAtMs > SESSION_GAP_MS) {
      items.push({ startAtMs: created, endAtMs: created, messages: [message] });
    } else {
      previous.endAtMs = created;
      previous.messages.push(message);
    }
  }
  return {
    items, validTimestampMessages: history.valid.length,
    invalidTimestampMessages: history.invalidDateMessages,
    futureTimestampMessages: history.futureTimestampMessages,
    ambiguousUndated: history.invalidDateMessages > 0 && !history.valid.length
  };
}

function isRecallQuestion(content) {
  return /^(?:(?:can|could) you remind me what we concluded|what (?:about|of) (?:the )?last time)[?.!]*$/i.test(content) ||
    /^what (?:did|were|have) (?:we|i|you)\s+(?:work on|working on|talk about|discuss|learn|learned|doing|do|build|building)\s+(?:yesterday|today|earlier(?: today)?|last night|last week|previous week|last time|before)[?.!]*$/i.test(content);
}

export function summarizeHistory(messages, { conclusionsOnly = false } = {}) {
  const readable = messages.map((message, index) => ({ ...message, index,
    text: typeof message.content === "string" ? message.content.replace(/\s+/g, " ").trim() : ""
  })).filter((message) => message.text);
  const byIndex = new Map(readable.map((message) => [message.index, message]));
  const isHistoricalRecall = (message) => message?.action?.type === "direct_recall" &&
    (message.action.period || message.action.trace?.mode === "conclusions");
  const eligible = readable.filter((message) => {
    if (message.role === "user") return !isRecallQuestion(message.text) &&
      !isHistoricalRecall(byIndex.get(message.index + 1));
    return !isHistoricalRecall(message);
  });
  const isConclusion = (message) => /\b(?:(?:we|i|you|they)\s+(?:have\s+)?(?:concluded|agreed|decided|settled on)\b|(?:decision|conclusion)\s*:)/i.test(message.text) &&
    !/\?|^(?:can|could|should|would|did|do|what|why|how)\b|\b(?:if|maybe|perhaps|might)\b|\b(?:not|never|havent|haven't)\s+(?:yet\s+)?(?:concluded|agreed|decided)\b/i.test(message.text);
  const candidates = conclusionsOnly ? eligible.filter(isConclusion) : eligible;
  // Reserve space for conclusions, then sample exchanges across the full range.
  // Their adjacent turns preserve the question/answer relationship where possible.
  const selected = new Set();
  const add = (message) => {
    if (message && selected.size < SUMMARY_TURNS) selected.add(message.index);
  };
  for (const message of candidates.filter(isConclusion).slice(-3)) {
    add(message);
    add(eligible.find((item) => item.index === message.index - 1));
  }
  const slots = SUMMARY_TURNS - selected.size;
  for (let i = 0; i < slots; i += 2) {
    const index = Math.round((i / Math.max(1, slots - 2)) * Math.max(0, candidates.length - 1));
    const message = candidates[index];
    add(message);
    add(candidates[index + (message?.role === "user" ? 1 : -1)]);
  }
  const excerpts = eligible.filter((message) => selected.has(message.index));
  const text = excerpts.map((message) => {
    const question = /\?$|^(?:what|why|how|can|could|should|did|do|is|are)\b/i.test(message.text);
    const label = message.role === "assistant" ? "APEX replied" : question ? "You asked" : "You said";
    return `${label}: "${message.text.slice(0, EXCERPT_CHARS)}${message.text.length > EXCERPT_CHARS ? "…" : ""}"`;
  }).join(" ");
  return {
    text, count: excerpts.length, readableTurns: eligible.length,
    retrievableUserStatements: eligible.filter((message) => message.role === "user").length,
    truncated: excerpts.length < eligible.length || excerpts.some((message) => message.text.length > EXCERPT_CHARS),
    unanswered: excerpts.length > 0 && excerpts.every((message) => message.role === "user"),
    conclusionsOnly
  };
}
