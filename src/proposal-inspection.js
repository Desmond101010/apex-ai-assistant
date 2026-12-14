// Inspection reads stored data only. It has no execution, storage or provider API.
export function proposalInspectionIntent(text, state) {
  const fields = {
    id: /\b(?:id|identifier)\b/,
    objective: /\bobjective\b/,
    constraints: /\bconstraints?\b/,
    steps: /\bsteps?\b/,
    dependencies: /\bdependenc(?:y|ies)\b/,
    requiredInputs: /\b(?:required inputs?|inputs?)\b/,
    risks: /\brisks?\b/,
    evidence: /\bevidence(?: references?)?\b/,
    successCriteria: /\bsuccess (?:criteria|conditions)\b/,
    unsupportedRequirements: /\bunsupported requirements?\b/,
    status: /\bstatus\b/,
    executionAuthorized: /\b(?:execution authorization|authorization)\b/
  };
  const requested = Object.keys(fields).filter((key) => fields[key].test(text));
  const inspect = /^(?:(?:please |can you |could you )?(?:show|display|list|read|inspect|describe|summarize)\b|what (?:is|are)\b|what about\b|and (?:its|the)\b)/.test(text);
  if (!inspect) return null;
  // Creation/edit/approval requests remain on their existing routes.
  if (/\b(?:create|propose|draft|revise|edit|approve|reject)\b/.test(text)) return null;
  const ids = [...new Set(text.match(/\bproposal_[a-z0-9-]+\b/g) || [])];
  const explicit = /\bproposal\b/.test(text) || ids.length > 0;
  const latest = /\b(?:latest|most recent|newest)\b/.test(text);
  const last = [...state.messages].reverse().find((item) => item.role === "assistant");
  const action = last?.action;
  const contextual = ["planner_proposal", "proposal_inspection"].includes(action?.type);
  const plan = /\bplan\b/.test(text);
  if (!explicit && !(latest && plan) && !(contextual && (requested.length || /\b(?:it|that|this)\b/.test(text)))) return null;
  const detailed = /\b(?:full|all) (?:details|fields)\b/.test(text);
  const intent = { fields: detailed ? Object.keys(fields) : requested.length ? requested : ["objective", "steps"], proposalId: null };
  const positive = text.replace(/\b(?:do not|dont|don't|never|without)\s+(?:execut\w*|run\w*|launch\w*)(?:\s+(?:it|anything|the steps))?/g, "");
  if (/\b(?:execute|run|launch)\b/.test(positive)) return { ...intent, error: "Inspection cannot authorize execution. Please request inspection separately." };
  const proposals = [...state.proposals.values()];
  if (ids.length > 1) return { ...intent, error: "Which proposal should I inspect? Please specify one proposal ID." };
  if (ids.length) intent.proposalId = ids[0];
  else if (latest) {
    const timestamp = (item) => Number.isFinite(Date.parse(item.createdAt)) ? Date.parse(item.createdAt) : -Infinity;
    proposals.sort((a, b) => timestamp(b) - timestamp(a) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
    intent.proposalId = proposals[0]?.id || null;
  } else if (contextual && action.proposalId) intent.proposalId = action.proposalId;
  else if (proposals.length === 1) intent.proposalId = proposals[0].id;
  else if (proposals.length > 1) return { ...intent, error: "Which proposal do you mean? Please specify its ID or ask for the latest proposal." };
  if (!intent.proposalId || !state.proposals.has(intent.proposalId)) {
    return { ...intent, error: intent.proposalId ? `No stored proposal matches ${intent.proposalId}.` : "There are no stored plan proposals to inspect." };
  }
  return intent;
}

export function renderProposalInspection(proposal, fields) {
  const quoted = (value) => JSON.stringify(value);
  const lines = [`Proposal ID: ${quoted(proposal.id)}`];
  for (const field of fields) {
    if (field === "id") continue;
    if (field === "steps") {
      lines.push("Steps (stored order):", ...proposal.steps.map((step) => `${step.id}: ${quoted(step.requirement)} (${step.availability})`));
    } else if (field === "dependencies") {
      lines.push("Dependencies:", ...proposal.steps.map((step) => `${step.id}: ${quoted(step.dependsOn)}`));
    } else if (field === "risks") {
      lines.push(`Risks: ${quoted(proposal.risk)}`, ...proposal.steps.map((step) => `${step.id}: ${quoted(step.risk)}`));
    } else if (field === "evidence") {
      lines.push(`Evidence references: ${quoted(proposal.evidenceReferences)}`, `Stored evidence: ${quoted(proposal.relevantContext)}`);
    } else if (Object.hasOwn(proposal, field)) {
      const labels = { objective: "Objective", constraints: "Constraints", requiredInputs: "Required inputs", successCriteria: "Success criteria",
        unsupportedRequirements: "Unsupported requirements", status: "Status", executionAuthorized: "Execution authorization" };
      lines.push(`${labels[field] || field}: ${quoted(proposal[field])}`);
    }
  }
  lines.push("Inspection only. No steps have been executed or authorized.");
  return lines.join("\n");
}
