import { conversationHistorySessions, conversationPeriodRange, historicalTimestamp, orderedHistory } from "./conversation-history.js";

const LIST_QUERY = /\b(?:first|second|third|other(?:\s+(?:one|option|company|project))?|previous|one we discussed|that company|that project|which one|what about the other|what did we choose|which did we choose)\b/i;
const ENTITY_KINDS = new Set(["company", "project"]);

function cleanItem(value) {
  return String(value || "").replace(/^[\s,;:.\-]+|[\s,;:.!?]+$/g, "")
    .replace(/\s+(?:instead|actually|correction)$/i, "")
    .replace(/\s+for\s+(?:the\s+)?(?:project\s+)?(?:notes?|note taking|comparison|evaluation)\b.*$/i, "")
    .replace(/^(?:the|a|an)\s+/i, "").replace(/\s+/g, " ").trim().slice(0, 120);
}

function splitItems(value) {
  return value.split(/\s*,\s*(?:and\s+|or\s+)?|\s+(?:and|or|versus|vs\.?)\s+/i)
    .map(cleanItem).filter((item) => item && !/^(?:we|i|you|they)\s+(?:should|could|might|can)\b/i.test(item));
}

function listFromText(content) {
  const text = String(content || "").replace(/\s+/g, " ").trim();
  const cues = [
    /\b(?:our\s+)?choice came down to\s+(.+?)\s+(?:versus|vs\.?|or|and)\s+(.+?)(?:[.!?]|$)/i,
    /\beither\s+(.+?)\s+or\s+(.+?)(?:[.!?]|$)/i,
    /\bgo with\s+(.+?)\s*,?\s+or\s+(.+?)(?:[.!?]|$)/i,
    /\b(.+?)\s+was one option[;,]\s*(.+?)\s+was the other(?:[.!?]|$)/i,
    /\bshortlist\s*[:\-]?\s*(.+?)(?:[.!?]|$)/i,
    /\b(?:alternatives?|choices?)\s+(?:are|were|include)\s+(.+?)(?:[.!?]|$)/i,
    /\b(?:final|last)\s+two\s+(?:are|were)\s+(.+?)(?:[.!?]|$)/i,
    /\b(?:we\s+)?considered\s+(.+?)(?:[.!?]|$)/i,
    /\bbetween\s+(.+?)\s+(?:and|or|versus|vs\.?)\s+(.+?)(?:[.!?]|$)/i,
    /\boptions?\s+(?:are|include|were)\s+(.+?)(?:[.!?]|$)/i,
    /\b(?:choosing between|choose between|compare(?:d)?)\s+(.+?)(?:[.!?]|$)/i,
    /\b(?:either\s+)?(.+?)\s+(?:versus|vs\.?|or)\s+(.+?)(?:[.!?]|$)/i
  ];
  for (const cue of cues) {
    const match = text.match(cue);
    if (!match) continue;
    const values = match[2] ? [...splitItems(match[1]), ...splitItems(match[2])] : splitItems(match[1]);
    const items = [...new Set(values)];
    if (items.length >= 2 && items.length <= 8) return items;
  }
  const numbered = [...text.matchAll(/(?:^|\s)(?:\d+[.)]|[-•])\s*([^;\n]+?)(?=(?:\s+\d+[.)]|\s+[-•]|$))/g)]
    .map((match) => cleanItem(match[1]));
  return numbered.length >= 2 ? numbered.slice(0, 8) : null;
}

function groupedListsFromText(content) {
  return String(content || "").replace(/\s+/g, " ").split(/(?<=[!?])\s+|(?<!\d)(?<!vs)\.\s+|;\s*(?=(?:for|regarding|as for)\s+[a-z][\w -]*?\s*,|(?:the\s+)?[a-z][\w -]*?\s*:\s*(?:options?|choices?|alternatives?|shortlist)\b)/i)
    .flatMap((segment) => {
      let group = null;
      const groupPatterns = [
        /^\s*(?:for|regarding|as for)\s+([a-z][\w -]*?)\s*,\s*(?=(?:options?|choices?|alternatives?|shortlist)\b)/i,
        /^\s*(?:the\s+)?([a-z][\w -]*?)\s*:\s*(?=(?:options?|choices?|alternatives?|shortlist)\b)/i,
        /^\s*(?:the\s+)?([a-z][\w -]*?)\s+(?=(?:options?|choices?|alternatives?)\s+(?:are|include|were)\b)/i
      ];
      for (const pattern of groupPatterns) {
        const match = segment.match(pattern);
        if (match) { group = cleanItem(match[1]).toLowerCase(); break; }
      }
      if (group?.startsWith("the ")) group = group.slice(4);
      const items = listFromText(segment);
      return items ? [{ group, items, segment: segment.trim() }] : [];
    });
}

function normalizeGroup(value) {
  return String(value || "").toLowerCase().replace(/^(?:the|a|an)\s+/, "").replace(/s$/, "").trim();
}

function requestedGroup(text) {
  const ordinal = text.match(/\b(?:first|second|third|other|previous)\s+(?:the\s+)?([a-z][\w-]+)\s+(?:option|item|choice|one)\b/i)?.[1];
  const prepositional = text.match(/\b(?:in|for|from|within)\s+(?:the\s+)?([a-z][\w-]+)\s+(?:list|group|options?)\b/i)?.[1];
  const direct = text.match(/\b([a-z][\w-]+)\s+(?:option|list|group)\b/i)?.[1];
  const candidate = ordinal || prepositional || direct;
  return candidate && !/^(?:one|option|item|choice|list|group|first|second|third|other|previous|which|what|who|did|was|were|is|are)$/i.test(candidate) ? normalizeGroup(candidate) : null;
}

function extractNamedEntities(messages, referenceDate) {
  const entities = [];
  for (const entry of orderedHistory(messages, referenceDate).valid) {
    const { message, created, index } = entry;
    const content = String(message.content || "");
    const found = [];
    for (const match of content.matchAll(/\b(?:the\s+)?(company|project)\s+(?:(?:is|was)\s+)?(?:called|named|known as|now called|is now called|was called)\s+([A-Z][\w-]*(?:\s+[A-Z][\w-]*)*)/gi)) {
      found.push({ kind: match[1].toLowerCase(), name: cleanItem(match[2]) });
    }
    for (const match of content.matchAll(/\b([A-Z][\w-]*(?:\s+[A-Z][\w-]*)*)\s+(?:company|project)\b/g)) {
      found.push({ kind: /\bproject$/i.test(match[0]) ? "project" : "company", name: cleanItem(match[1]) });
    }
    for (const entity of found) {
      if (!ENTITY_KINDS.has(entity.kind) || !entity.name) continue;
      if (/^(?:the|a|an|our|my|your|this|that)$/i.test(entity.name)) continue;
      if (/\b(?:correction|actually|instead|changed|update)\b/i.test(content)) {
        const previousIndex = entities.findLastIndex((prior) => prior.kind === entity.kind);
        if (previousIndex >= 0) entities.splice(previousIndex, 1);
      }
      entities.push({ ...entity, id: message.id, content: content.slice(0, 1000), createdAt: message.createdAt, created, historyIndex: index });
    }
  }
  return entities;
}

function hasInterveningTopicShift(messages, anchor, labels, referenceDate) {
  return orderedHistory(messages, referenceDate).valid.some(({ message, index }) => {
    if (message.role !== "user" || index <= anchor.historyIndex) return false;
    const text = String(message.content || "").toLowerCase();
    if (/^(?:new topic|changing (?:the )?subject|unrelated|lets talk about something else|let us talk about something else)\b/i.test(text)) return true;
    if (labels.some((label) => label && text.includes(label.toLowerCase()))) return false;
    return !/\b(?:it|this|that|they|them|first|second|third|other|previous|option|company|project|compare|comparison|cheaper|better|which one|what about)\b/i.test(text);
  });
}

export function extractConversationLists(messages, referenceDate = new Date(), timeZone = "UTC") {
  const history = orderedHistory(messages, referenceDate).valid;
  const lists = [];
  for (const entry of history) {
    const { message, created } = entry;
    if (message.role === "assistant" && /(?:file|computer|tool|planner)_/i.test(String(message.action?.type || ""))) continue;
    const groups = groupedListsFromText(message.content);
    for (const { group, items, segment } of groups) lists.push({ id: message.id, role: message.role, group, items,
      content: segment.slice(0, 1000), createdAt: message.createdAt, created, historyIndex: entry.index });
  }
  // An explicit correction replaces only the prior list that shares an item.
  for (let index = 0; index < lists.length; index += 1) {
    const current = lists[index];
    if (!/\b(?:correction|actually|instead|changed my mind|update)\b/i.test(current.content)) continue;
    const priorIndex = lists.slice(0, index).findLastIndex((prior) => normalizeGroup(prior.group) === normalizeGroup(current.group) &&
      prior.items.some((item) => current.items.some((next) => next.toLowerCase() === item.toLowerCase())));
    if (priorIndex >= 0) lists.splice(priorIndex, 1);
  }
  return lists;
}

export function classifyHistoricalEntityReference(message) {
  const text = String(message || "").trim();
  if (/^what about (?:the )?other one\??$/i.test(text)) return null;
  const fragment = /^(?:the\s+)?(?:first|second|third|other|previous)\s+(?:one|option|company|project)$/i.test(text);
  const groupSelection = /\b(?:which|what)\s+[\w-]+\s+(?:option|item|choice)\s+did\s+(?:we|i)\s+(?:choose|pick|select)\b/i.test(text);
  if ((!LIST_QUERY.test(text) && !groupSelection) || (!fragment && !/^(?:what|which|who|tell me|remind me|do you remember|and what|and which|what about|the one we discussed)\b/i.test(text))) return null;
  if (/\b(?:open|launch|start|execute|use|select|choose)\b/i.test(text) && !/\b(?:did we choose|which one|what was|what is|remind me|do you remember)\b/i.test(text)) return null;
  const period = text.match(/\b(yesterday|today|last week|previous week|earlier today|last time)\b/i)?.[1]?.toLowerCase() || null;
  const ordinal = text.match(/\b(first|second|third|other|previous)\b/i)?.[1]?.toLowerCase() || null;
  const selected = /\b(?:what did we choose|which did we choose|which one did we (?:pick|choose)|(?:which|what)\s+[\w-]+\s+(?:option|item|choice)\s+did\s+(?:we|i)\s+(?:choose|pick|select))\b/i.test(text);
  return { type: "historical_entity_reference", period, ordinal, selected, group: requestedGroup(text), query: text };
}

export function resolveHistoricalEntityReference(messages, intent, referenceDate = new Date(), timeZone = "UTC") {
  const kind = String(intent.query || "").match(/\b(company|project)\b/i)?.[1]?.toLowerCase();
  if (kind) {
    let entities = extractNamedEntities(messages, referenceDate).filter((entity) => entity.kind === kind);
    if (intent.period && intent.period !== "last time") {
      const range = conversationPeriodRange(intent.period, referenceDate, timeZone);
      entities = entities.filter((entity) => entity.created >= range.start.getTime() && entity.created < range.end.getTime());
    }
    const distinct = entities.filter((entity, index) => entities.findIndex((candidate) => candidate.name.toLowerCase() === entity.name.toLowerCase()) === index);
    if (!intent.period && distinct.length) {
      const anchor = distinct.at(-1);
      if (hasInterveningTopicShift(messages, anchor, [anchor.name], referenceDate)) return { status: "not_found", candidates: [] };
    }
    if (intent.ordinal === "previous") {
      const target = distinct.at(-2);
      return target ? { status: "resolved", item: target.name, list: target, entityKind: kind } : { status: "not_found", candidates: [] };
    }
    if (distinct.length === 1) return { status: "resolved", item: distinct[0].name, list: distinct[0], entityKind: kind };
    if (distinct.length > 1) return { status: "ambiguous", candidates: distinct.slice(-4).map((entity) => ({ id: entity.id, content: entity.name, createdAt: entity.createdAt })) };
    return { status: "not_found", candidates: [] };
  }
  let lists = extractConversationLists(messages, referenceDate, timeZone);
  const group = intent.group || requestedGroup(intent.query || "");
  if (group) {
    lists = lists.filter((list) => normalizeGroup(list.group) === group);
  }
  if (intent.period && intent.period !== "last time") {
    const range = conversationPeriodRange(intent.period, referenceDate, timeZone);
    lists = lists.filter((list) => list.created >= range.start.getTime() && list.created < range.end.getTime());
  } else if (intent.period === "last time") {
    const sessions = conversationHistorySessions(messages, referenceDate).items;
    const current = sessions.at(-1);
    const currentIsActive = current && referenceDate.getTime() - current.endAtMs <= 45 * 60_000;
    const previous = sessions.at(currentIsActive ? -2 : -1);
    const ids = new Set((previous?.messages || []).map((message) => message.id));
    lists = lists.filter((list) => ids.has(list.id));
  }
  if (!lists.length) return { status: "not_found", candidates: [] };
  if (group && lists.length > 1) return { status: "ambiguous", candidates: lists.slice(-4).map((list) => ({
    id: list.id + ":" + (list.group || "ungrouped"), content: (list.group ? list.group + ": " : "") + list.items.join("; "), createdAt: list.createdAt
  })) };
  const selections = orderedHistory(messages, referenceDate).valid.flatMap(({ message }) => {
    const content = String(message.content || "");
    const match = content.match(/\bi changed my mind and (?:chose|picked|selected)\s+([^.!?]+)/i) ||
      content.match(/\b(?:we|i)\s+(?:chose|selected|picked|prefer(?:red)?|went with)\s+([^.!?]+)/i);
    if (!match) return [];
    const value = cleanItem(match[1]).replace(/\s+(?:from|between)\s+.*$/i, "");
    return value ? [{ value, message }] : [];
  });
  const latestList = lists.at(-1);
  if (!intent.period && hasInterveningTopicShift(messages, latestList, latestList.items, referenceDate)) {
    return { status: "not_found", candidates: [] };
  }
  const latestSelection = selections.at(-1);
  const conflictingSelections = selections.length > 1 && !/\b(?:actually|correction|instead|changed my mind|update)\b/i.test(latestSelection.message.content || "") &&
    selections.some((selection) => selection.value.toLowerCase() !== latestSelection.value.toLowerCase());
  if (intent.selected && conflictingSelections) return { status: "ambiguous", candidates: selections.slice(-3).map((selection) => ({
    id: selection.message.id, content: selection.value, createdAt: selection.message.createdAt
  })) };
  if (intent.selected) {
    if (latestSelection && (!group || lists.some((list) => list.items.some((item) => item.toLowerCase() === latestSelection.value.toLowerCase())))) {
      const parent = [...lists].reverse().find((list) => list.created <= historicalTimestamp(latestSelection.message.createdAt)) || lists.at(-1);
      return { status: "resolved", item: latestSelection.value, list: parent };
    }
  }
  const latest = latestList;
  if (!group && lists.length > 1) {
    const sameMessageGroups = new Set(lists.filter((list) => list.id === latest.id).map((list) => normalizeGroup(list.group)));
    if (sameMessageGroups.size > 1) return { status: "ambiguous", candidates: lists.filter((list) => list.id === latest.id).map((list) => ({
      id: list.id + ":" + (list.group || "ungrouped"), content: (list.group ? list.group + ": " : "") + list.items.join("; "), createdAt: list.createdAt
    })) };
  }
  const applicable = intent.period ? lists : lists.filter((list) => list.items.some((item) => latest.items.includes(item)));
  if (!intent.period && lists.length > 1 && applicable.length !== lists.length) {
    return { status: "ambiguous", candidates: lists.slice(-3).map((list) => ({ id: list.id, content: list.items.join("; "), createdAt: list.createdAt })) };
  }
  const chosen = intent.period ? (lists.length === 1 ? lists[0] : null) : latest;
  if (!chosen) return { status: "ambiguous", candidates: lists.slice(-3).map((list) => ({ id: list.id, content: list.items.join("; "), createdAt: list.createdAt })) };
  if (intent.ordinal === "other" && latestSelection && chosen.items.length === 2) {
    const alternative = chosen.items.filter((item) => item.toLowerCase() !== latestSelection.value.toLowerCase());
    if (alternative.length === 1) return { status: "resolved", item: alternative[0], list: chosen };
  }
  if (intent.ordinal === "other" || intent.ordinal === "previous") {
    return { status: "ambiguous", candidates: chosen.items.map((item, index) => ({ id: `${chosen.id}:${index}`, content: item, createdAt: chosen.createdAt })) };
  }
  const index = { first: 0, second: 1, third: 2 }[intent.ordinal];
  if (index === undefined) return { status: "ambiguous", candidates: chosen.items.map((item, itemIndex) => ({
    id: `${chosen.id}:${itemIndex}`, content: item, createdAt: chosen.createdAt
  })) };
  if (!chosen.items[index]) return { status: "not_found", candidates: [] };
  return { status: "resolved", item: chosen.items[index], list: chosen };
}
