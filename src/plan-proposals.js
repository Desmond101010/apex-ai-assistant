import { randomUUID } from "node:crypto";

const MAX_STEPS = 8;
const STATUSES = ["proposed", "needs_clarification", "rejected"];
const RISKS = ["read_only", "local_side_effect", "external", "unsupported"];
const text = (value) => typeof value === "string" ? value.trim() : "";
const object = (value) => value && typeof value === "object" && !Array.isArray(value);
const strings = (value) => Array.isArray(value) && value.every((item) => typeof item === "string");
const onlyKeys = (value, keys) => object(value) && Object.keys(value).every((key) => keys.includes(key));

export function extractProposalGoal(message) {
  const raw = text(message).replace(/^apex\s*[,;:]?\s*/i, "");
  const match = raw.match(/^(?:(?:propose|draft) (?:a )?(?:structured )?plan(?: proposal)?|(?:create|make) (?:a )?(?:structured plan(?: proposal)?|plan proposal))(?:\s+(?:to|for))?\s+(.+)$/i);
  return match?.[1] || null;
}

function constraint(textValue, index) {
  let effect = "literal";
  if (/\b(?:do not|don't|never|without)\b.*\bdelet\w*/i.test(textValue)) effect = "no_delete";
  else if (/\b(?:do not|don't|never|without)\b.*\b(?:internet|network|online)\b/i.test(textValue)) effect = "offline";
  else if (/\blocal tools only\b/i.test(textValue)) effect = "local_only";
  else if (/^ask before\b/i.test(textValue)) effect = "ask_before_changes";
  else if (/^only inspect\b/i.test(textValue)) effect = "inspection_only";
  return { id: `constraint-${index + 1}`, text: textValue, effect,
    kind: /^(?:do not|don't|never|without)\b/i.test(textValue) ? "prohibition" : effect === "inspection_only" ? "scope" : "requirement" };
}

function operation(textValue) {
  if (/^(?:delet\w*|remov\w*|eras\w*)\b/i.test(textValue)) return "delete";
  if (/^(?:open\w*|launch\w*|start\w*)\b/i.test(textValue)) return "open";
  if (/^(?:creat\w*|add\w*|mak\w*)\b/i.test(textValue)) return "create";
  if (/^(?:writ\w*|chang\w*|modif\w*)\b/i.test(textValue)) return "write";
  if (/^(?:copy\w*|typ\w*)\b/i.test(textValue)) return "copy";
  if (/^send\w*\b/i.test(textValue)) return "send";
  return null;
}

function interpretRequest(request) {
  const goals = [];
  const constraints = [];
  const clauses = request.replace(/^apex\s*[,;:]?\s*/i, "")
    .split(/[,;]|\.\s+|\s+(?:and then|then|after that|but)\s+|\s+and\s+(?=(?:inspect|identify|organize|open|launch|create|find|search|delete|write|copy|send|use|ask|do|only|keep|don't)\b)/i)
    .map((item) => item.trim().replace(/[.!]+$/, "")).filter(Boolean);
  for (const clause of clauses) {
    const inline = /^(?:do not|don't|never|without|only|ask before|use|keep|within|under|by\s+\d|must)\b/i.test(clause)
      ? -1 : clause.search(/\s+(?:without\b|only\b|within\b|under\b|by\s+\d)/i);
    const parts = inline > 0 ? [clause.slice(0, inline), clause.slice(inline).trim()] : [clause];
    for (const part of parts) {
      if (/^(?:do not|don't|never|without|only|ask before|use|keep|within|under|by\s+\d|must)\b/i.test(part)) {
        constraints.push(constraint(part, constraints.length));
        if (/^only inspect\b/i.test(part)) goals.push(part.replace(/^only /i, ""));
      } else goals.push(part);
    }
  }
  return { goals, constraints };
}

// Pure proposal generation: capability definitions are supplied by the existing
// registry. There are no operation functions, provider clients or filesystem APIs.
export function createPlanProposal(request, { capabilities = [], targets = [], inputs = {}, context = [], now = new Date(), previous = null } = {}) {
  if (!text(request) || request.length > 4000) throw new Error("Proposal request must contain 1–4000 characters.");
  if (!object(inputs) || Object.keys(inputs).length > 16 || Object.entries(inputs).some(([key, value]) =>
    !/^[a-z0-9_.-]{1,80}$/i.test(key) || typeof value !== "string" || !value.trim() || value.length > 300)) {
    throw new Error("Proposal inputs must be bounded named text values.");
  }
  let { goals, constraints } = interpretRequest(extractProposalGoal(request) || request);
  const objectiveInput = !goals.length && text(inputs.objective);
  if (objectiveInput) {
    const clarified = interpretRequest(objectiveInput);
    goals = clarified.goals;
    constraints = [...constraints, ...clarified.constraints].map((item, index) => ({ ...item, id: `constraint-${index + 1}` }));
  }
  const available = new Set(capabilities.filter((item) => item.available !== false).map((item) => item.id));
  const steps = [];
  const requiredInputs = [];
  const unsupportedRequirements = [];
  const ambiguities = [];
  const relevantContext = context.slice(0, 6).map((item) => ({ id: text(item.id), type: text(item.type),
    excerpt: text(item.excerpt).slice(0, 400), createdAt: typeof item.createdAt === "string" ? item.createdAt : null }));
  const evidenceReferences = relevantContext.map((item) => item.id);
  function input(key, label, initial = null) {
    const value = initial || inputs[key] || null;
    if (!requiredInputs.some((item) => item.key === key)) requiredInputs.push({ key, label, value, required: true });
    return value;
  }
  function add(requirement, capabilityId, expectedOutcome, { args = {}, risk = "read_only", fields = [], reason = "No existing capability is exposed to structured proposals for this requirement." } = {}) {
    if (steps.length >= MAX_STEPS) {
      unsupportedRequirements.push({ requirement, reason: "The eight-step proposal limit was reached; this requirement remains unresolved." });
      return null;
    }
    const id = `step-${steps.length + 1}`;
    const supported = capabilityId !== null && available.has(capabilityId);
    if (!supported) unsupportedRequirements.push({ requirement, reason });
    const keys = [];
    for (const [field, label, initial] of fields) {
      const key = `${id}.${field}`;
      keys.push(key);
      const value = input(key, label, initial);
      if (value) args[field] = value;
    }
    const step = { id, requirement, capabilityId: supported ? capabilityId : null,
      availability: supported ? "available" : "unsupported", executable: false,
      dependsOn: steps.length ? [steps.at(-1).id] : [], args, requiredInputs: keys,
      expectedOutcome, successConditions: [expectedOutcome], risk: supported ? risk : "unsupported",
      evidenceReferences: [...evidenceReferences] };
    steps.push(step);
    return step;
  }
  let inspected = false;
  const inspect = (requirement, reuse = false) => {
    if (reuse && inspected) return;
    inspected = true;
    const file = requirement.match(/[\w/-]+\.(?:js|json|html|css|md|txt)\b/i)?.[0] || null;
    add(requirement, "search_project_files", "Candidate project files are listed for the supplied query; this is not a complete duplicate analysis.",
      { fields: [["query", "Which filename or search query should be inspected?", file]] });
  };
  const organizations = [];
  for (const goal of goals) {
    for (const item of constraints.filter((entry) => entry.kind === "prohibition")) {
      const forbidden = item.text.replace(/^(?:do not|don't|never|without)\s+/i, "");
      const op = operation(forbidden);
      const terms = forbidden.split(/\s+/).slice(1).filter((word) => !/^(?:a|an|the|any|anything|all|my)$/i.test(word));
      const mentioned = (word) => new RegExp(`\\b${word.replace(/[^a-z0-9]/gi, "").replace(/s$/i, "")}s?\\b`, "i").test(goal);
      if (op && op === operation(goal) && (!terms.length || terms.some(mentioned))) {
        ambiguities.push(`The objective "${goal}" conflicts with "${item.text}".`);
      }
    }
    if (/^(?:organize|sort|reorganize)\b.*\b(?:project|files?|folders?)\b/i.test(goal)) {
      inspect(goal); organizations.push(goal);
    } else if (/\b(?:identify|find|report)\b.*\bduplicates?\b/i.test(goal)) {
      inspect(goal, true);
      add(goal, null, "A duplicate report identifies matching files with evidence, without deleting them.");
    } else if (/^(?:inspect|find|search|look for)\b.*\b(?:project|files?|folders?|directory|\w+\.(?:js|json|md|txt|html|css))\b/i.test(goal)) {
      inspect(goal);
    } else if (/^(?:open|launch|start)\b/i.test(goal)) {
      const target = targets.find((item) => goal.toLowerCase().includes(item.label.toLowerCase()) ||
        new RegExp(`\\b${item.id.replace(/_/g, " ")}\\b`, "i").test(goal));
      const generic = /^(?:open|launch|start) (?:an? |the )?(?:app|application|tool)$/i.test(goal);
      add(goal, target || generic ? "open_computer_target" : null,
        "The requested known target has a launch result; actual window verification still needs implementation.",
        { args: target ? { target: target.id } : {}, risk: target?.kind === "web" ? "external" : "local_side_effect",
          fields: generic ? [["target", "Which existing computer target should the proposal reference?", null]] : [] });
    } else if (/^(?:create|add|make)\b.*\b(?:task|note|reminder)\b/i.test(goal)) {
      const kind = goal.match(/\b(task|note|reminder)\b/i)[1].toLowerCase();
      const value = goal.replace(new RegExp(`^(?:create|add|make) (?:a )?${kind}\\s*(?::|to)?\\s*`, "i"), "").trim();
      const field = kind === "note" ? "content" : "title";
      const args = kind === "task" ? { priority: "normal" } : kind === "reminder" ? { dueAt: "" } : { title: value.slice(0, 60) };
      add(goal, `create_${kind}`, `A ${kind} record exists with the supplied ${field}.`,
        { args, risk: "local_side_effect", fields: [[field, `What ${kind} ${field} is required?`, value !== goal && value ? value : null]] });
    } else if (/^(?:copy|type)\s+/i.test(goal)) {
      add(goal, "copy_text", "The supplied text is copied to the clipboard; typing into another app is not provided by this capability.",
        { risk: "local_side_effect", args: { text: goal.replace(/^(?:copy|type)\s+/i, "") } });
    } else {
      const external = /\b(?:internet|online|web|email|send|research)\b/i.test(goal);
      add(goal, null, `An explicit supported implementation is needed for: ${goal}`);
      if (external && constraints.some((item) => ["offline", "local_only"].includes(item.effect))) {
        ambiguities.push(`The requirement "${goal}" conflicts with the offline/local-only constraint.`);
      }
    }
  }
  for (const organization of organizations) add(organization, null, "An evidence-based proposed directory organization is produced without moving or deleting files.");
  const scoped = constraints.find((item) => item.effect === "inspection_only");
  if (scoped) {
    const directory = scoped.text.replace(/^only inspect\s+/i, "").replace(/^(?:in|within)\s+/i, "");
    input("directory", "Which directory is permitted for inspection?", /^(?:this|that|the) directory$/i.test(directory) ? null : directory);
    if (steps.some((step) => step.risk !== "read_only" && step.availability === "available")) ambiguities.push("The inspection-only constraint conflicts with a proposed side effect.");
  }
  if (constraints.some((item) => ["offline", "local_only"].includes(item.effect)) && steps.some((step) => step.risk === "external")) {
    ambiguities.push("Opening a web target conflicts with the offline/local-only constraint.");
  }
  if (!goals.length || objectiveInput) input("objective", "What result should this proposal describe?", objectiveInput || null);
  const knownInputKeys = new Set(requiredInputs.map((item) => item.key));
  if (Object.keys(inputs).some((key) => !knownInputKeys.has(key))) throw new Error("An input does not belong to this proposal.");
  const missingInformation = requiredInputs.filter((item) => !item.value).map((item) => ({ key: item.key, question: item.label }));
  const proposal = {
    id: previous?.id || `proposal_${randomUUID()}`, schemaVersion: 1, kind: "proposal", executable: false,
    executionAuthorized: false, revision: (previous?.revision || 0) + 1,
    sourceText: request, objective: goals.join(" and ") || "Clarify the objective", constraints, steps,
    requiredCapabilities: [...new Set(steps.map((step) => step.capabilityId).filter(Boolean))],
    requiredInputs, missingInformation, relevantContext, evidenceReferences,
    successCriteria: steps.map((step) => step.expectedOutcome), unsupportedRequirements, ambiguities,
    risk: steps.some((step) => step.risk === "unsupported") ? "unsupported" : steps.some((step) => step.risk === "external") ? "external" :
      steps.some((step) => step.risk === "local_side_effect") ? "local_side_effect" : "read_only",
    status: missingInformation.length || unsupportedRequirements.length || ambiguities.length ? "needs_clarification" : "proposed",
    createdAt: previous?.createdAt || now.toISOString(), updatedAt: now.toISOString()
  };
  const issues = validatePlanProposal(proposal, capabilities);
  if (issues.length) throw new Error(issues.join(" "));
  return proposal;
}

export function validatePlanProposal(proposal, capabilities = null) {
  const rootKeys = ["id", "schemaVersion", "kind", "executable", "executionAuthorized", "revision", "sourceText", "objective", "constraints", "steps", "requiredCapabilities", "requiredInputs", "missingInformation", "relevantContext", "evidenceReferences", "successCriteria", "unsupportedRequirements", "ambiguities", "risk", "status", "createdAt", "updatedAt"];
  if (!onlyKeys(proposal, rootKeys)) return ["Proposal must be an object containing only proposal fields."];
  const issues = [];
  try { if (JSON.stringify(proposal).length > 32_000) issues.push("Proposal exceeds its size limit."); }
  catch { return ["Proposal must contain serializable data only."]; }
  if (proposal.schemaVersion !== 1 || proposal.kind !== "proposal" || proposal.executable !== false || proposal.executionAuthorized !== false) issues.push("A proposal cannot authorize or enable execution.");
  if (!text(proposal.id) || !text(proposal.objective) || !text(proposal.sourceText) || proposal.sourceText.length > 4000 || !Number.isInteger(proposal.revision) || proposal.revision < 1) issues.push("Proposal identity, objective or revision is invalid.");
  if (!STATUSES.includes(proposal.status) || !RISKS.includes(proposal.risk)) issues.push("Proposal status or risk is invalid.");
  if (![proposal.createdAt, proposal.updatedAt].every((value) => typeof value === "string" && Number.isFinite(Date.parse(value)))) issues.push("Proposal timestamps are invalid.");
  for (const field of ["requiredCapabilities", "evidenceReferences", "successCriteria", "ambiguities"]) if (!strings(proposal[field])) issues.push(`Invalid ${field}.`);
  if (!Array.isArray(proposal.constraints) || proposal.constraints.some((item) => !onlyKeys(item, ["id", "text", "effect", "kind"]) || !text(item.id) || !text(item.text) || !["prohibition", "scope", "requirement"].includes(item.kind) || !["literal", "no_delete", "offline", "local_only", "ask_before_changes", "inspection_only"].includes(item.effect))) issues.push("Constraints are invalid.");
  if (!Array.isArray(proposal.requiredInputs) || proposal.requiredInputs.some((item) => !onlyKeys(item, ["key", "label", "value", "required"]) || !text(item.key) || !text(item.label) || item.required !== true || !(item.value === null || typeof item.value === "string"))) issues.push("Required inputs are invalid.");
  if (!Array.isArray(proposal.missingInformation) || proposal.missingInformation.some((item) => !onlyKeys(item, ["key", "question"]) || !text(item.key) || !text(item.question))) issues.push("Missing information is invalid.");
  if (!Array.isArray(proposal.unsupportedRequirements) || proposal.unsupportedRequirements.some((item) => !onlyKeys(item, ["requirement", "reason"]) || !text(item.requirement) || !text(item.reason))) issues.push("Unsupported requirements are invalid.");
  if (!Array.isArray(proposal.relevantContext) || proposal.relevantContext.length > 6 || proposal.relevantContext.some((item) => !onlyKeys(item, ["id", "type", "excerpt", "createdAt"]) || !text(item.id) || typeof item.excerpt !== "string" || item.excerpt.length > 400)) issues.push("Evidence context is invalid.");
  if (!Array.isArray(proposal.steps) || proposal.steps.length > MAX_STEPS) return [...issues, "A proposal must have at most eight steps."];
  if (!proposal.steps.length && proposal.status === "proposed") issues.push("A proposed plan must contain at least one step.");
  const previous = new Set();
  const known = capabilities ? new Set(capabilities.filter((item) => item.available !== false).map((item) => item.id)) : null;
  const inputKeys = new Set((Array.isArray(proposal.requiredInputs) ? proposal.requiredInputs : []).map((item) => item?.key));
  const evidenceIds = new Set((Array.isArray(proposal.relevantContext) ? proposal.relevantContext : []).map((item) => item?.id));
  for (const step of proposal.steps) {
    if (!onlyKeys(step, ["id", "requirement", "capabilityId", "availability", "executable", "dependsOn", "args", "requiredInputs", "expectedOutcome", "successConditions", "risk", "evidenceReferences"])) { issues.push("Unexpected step fields."); continue; }
    if (!text(step.id) || previous.has(step.id) || !strings(step.dependsOn) || step.dependsOn.some((id) => !previous.has(id))) issues.push("Step dependencies must reference unique preceding steps.");
    if (step.executable !== false || !RISKS.includes(step.risk) || !text(step.requirement) || !text(step.expectedOutcome) || !strings(step.successConditions)) issues.push("Invalid inert step description.");
    if (!object(step.args) || Object.values(step.args).some((value) => !["string", "number", "boolean"].includes(typeof value) && value !== null)) issues.push("Step arguments must be plain data.");
    if (!strings(step.requiredInputs) || step.requiredInputs.some((id) => !inputKeys.has(id))) issues.push("Unknown step input.");
    if (!strings(step.evidenceReferences) || step.evidenceReferences.some((id) => !evidenceIds.has(id))) issues.push("Unknown step evidence.");
    if (step.availability === "available") {
      if (!text(step.capabilityId) || (known && !known.has(step.capabilityId))) issues.push("Unknown capability identifier.");
    } else if (step.availability !== "unsupported" || step.capabilityId !== null) issues.push("Unavailable capabilities must be explicit.");
    previous.add(step.id);
  }
  if (Array.isArray(proposal.requiredCapabilities)) {
    const used = new Set(proposal.steps.map((step) => step?.capabilityId).filter(Boolean));
    if (proposal.requiredCapabilities.some((id) => !used.has(id)) || [...used].some((id) => !proposal.requiredCapabilities.includes(id))) issues.push("Required capabilities must match the proposed steps.");
  }
  if (Array.isArray(proposal.unsupportedRequirements) && proposal.steps.some((step) => step?.availability === "unsupported" &&
    !proposal.unsupportedRequirements.some((item) => item?.requirement === step.requirement))) issues.push("Unsupported steps must remain visible.");
  if (proposal.status === "proposed" && [proposal.missingInformation, proposal.unsupportedRequirements, proposal.ambiguities].some((items) => Array.isArray(items) && items.length)) issues.push("Unresolved proposals require clarification.");
  return [...new Set(issues)];
}

export function normalizePlanProposal(value) {
  try { return validatePlanProposal(value).length ? null : structuredClone(value); }
  catch { return null; }
}
