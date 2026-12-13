import { type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type RouteRequest, TASK_BUDGETS, type ContextBudget, type UserTurn } from "./contracts.ts";
import { DELIBERATE_SKILLS, PLANNING_SKILLS, WORK_SKILLS, MAX_PROMPT_CHARS, MAX_SKILL_PURPOSE_CHARS, GROK_REQUEST_RE, DECISION_OUTPUT_RE, DELIBERATE_RE, JUDGMENT_PURPOSE_RE, COMPRESSION_ONLY_RE, FORMAT_ONLY_RE, NOTES_ONLY_RE, EXECUTE_NOW_RE, AGREED_EXECUTION_RE, DECIDED_EXECUTION_RE, DELIBERATE_FOLLOWUP_RE, REFERENTIAL_REPLY_RE, REVIEW_RE, EXEC_PLAN_RE, PLAN_RE, NEW_TASK_RE, BUDGET_CONTINUE_RE, LIGHT_TASK_RE, SCOPED_WORK_RE, DEEP_RESEARCH_TASK_RE, BROAD_SCOPE_RE, RETAIN_EVIDENCE_RE, DECLINE_EVIDENCE_RE, FULL_EVIDENCE_RE } from "./policy.ts";
import { parseUserTurn, findSkillPurpose } from "./skills.ts";
import { extractText } from "./messages.ts";

export function budgetForTurn({ text, skill }: UserTurn, pi: ExtensionAPI): ContextBudget {
	const task = text.trim().replace(NEW_TASK_RE, "").replace(GROK_REQUEST_RE, "")
		.replace(/^[	 ]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[	 ]*\1[	 ]*$|(?![\s\S]))/gm, "")
		.slice(0, MAX_PROMPT_CHARS).trim();
	const broad = BROAD_SCOPE_RE.test(task);
	const evidence = task.split(/[。！？!?,，；;\n]/).filter((clause) =>
		RETAIN_EVIDENCE_RE.test(clause) && !DECLINE_EVIDENCE_RE.test(clause));
	if (evidence.length && (broad || evidence.some((clause) => FULL_EVIDENCE_RE.test(clause)))) return TASK_BUDGETS.evidence;
	const decision = DECISION_OUTPUT_RE.test(task);
	if (!evidence.length && !decision && (LIGHT_TASK_RE.test(task) || COMPRESSION_ONLY_RE.test(task) || FORMAT_ONLY_RE.test(task) || NOTES_ONLY_RE.test(task))) {
		return TASK_BUDGETS.light;
	}
	if (DEEP_RESEARCH_TASK_RE.test(task)) return TASK_BUDGETS.evidence;
	if (broad || evidence.length || SCOPED_WORK_RE.test(task) || decision || DELIBERATE_RE.test(task) ||
		REVIEW_RE.test(task) || EXEC_PLAN_RE.test(task) || PLAN_RE.test(task)) {
		return TASK_BUDGETS.work;
	}
	// Fall back to the skill's purpose only when there is no task body to override it.
	if (!task && skill && (DELIBERATE_SKILLS.has(skill) || PLANNING_SKILLS.has(skill) || WORK_SKILLS.has(skill) ||
		JUDGMENT_PURPOSE_RE.test(findSkillPurpose(pi, skill)?.slice(0, MAX_SKILL_PURPOSE_CHARS) ?? ""))) {
		return TASK_BUDGETS.work;
	}
	return TASK_BUDGETS.light;
}

function* budgetUserMessages(request: RouteRequest, ctx: ExtensionContext) {
	// Raw branch messages keep user intent available after folding. The provider projection
	// can also contain synthetic "user" messages (compaction summaries, extension output).
	const branch = ctx.sessionManager?.getBranch() ?? [];
	let found = false;
	for (let i = branch.length - 1; i >= 0; i--) {
		const entry = branch[i];
		if (entry.type !== "message" || entry.message.role !== "user") continue;
		found = true;
		yield entry.message;
	}
	if (found) return;
	for (let i = request.messages.length - 1; i >= 0; i--) {
		const message = request.messages[i];
		if (message.role === "user") yield message;
	}
}

export function taskContextBudget(request: RouteRequest, ctx: ExtensionContext, pi: ExtensionAPI): ContextBudget {
	if (request.purpose === "summary" || request.reason === "direct") return TASK_BUDGETS.light;
	let budget: ContextBudget = TASK_BUDGETS.light;
	for (const message of budgetUserMessages(request, ctx)) {
		const turn = parseUserTurn(extractText(message.content));
		const text = turn.text.trim().replace(GROK_REQUEST_RE, "").trim();
		const execution = text.replace(/^(?:好[的]?|行|可以)[，,、。！!\s]+/, "");
		const next = budgetForTurn(turn, pi);
		if (next > budget) budget = next;
		if (budget === TASK_BUDGETS.evidence || NEW_TASK_RE.test(text)) break;
		if (!BUDGET_CONTINUE_RE.test(text) && !DELIBERATE_FOLLOWUP_RE.test(text) && !REFERENTIAL_REPLY_RE.test(text) &&
			!AGREED_EXECUTION_RE.test(execution) && !DECIDED_EXECUTION_RE.test(execution) && !EXECUTE_NOW_RE.test(execution) && !/^(?:行|按你说的|ok(?:ay)?|yes)[。.!！\s]*$/i.test(text)) break;
	}
	return budget;
}
