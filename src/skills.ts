import { type Message } from "@earendil-works/pi-ai";
import { parseSkillBlock, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type Lane, type RouterState, type Classification, type UserTurn, type FusionPlugin } from "./contracts.ts";
import { DELIBERATE_SKILLS, PLANNING_SKILLS, WORK_SKILLS, CONTINUE_RE, SKILL_NAV_RE, ADDITIONAL_DELIVERABLE_RE, DECISION_OUTPUT_RE, DELIBERATE_RE, COMPRESSION_ONLY_RE, FORMAT_ONLY_RE, NOTES_ONLY_RE, EXECUTE_NOW_RE, AGREED_EXECUTION_RE, DECIDED_EXECUTION_RE, DEFER_IMPLEMENTATION_RE, DIRECT_CODE_REQUEST_RE, ASK_MORE_RE, DELIBERATE_FOLLOWUP_RE, REFERENTIAL_REPLY_RE, ASKED_OPTION_RE, ANSWER_TO_QUESTION_RE, NEW_TASK_RE } from "./policy.ts";

export function parseUserTurn(text: string, hasImages = false): UserTurn {
	const block = parseSkillBlock(text);
	if (block) return { text: block.userMessage ?? "", skill: block.name, hasImages };
	const command = /^\/(skill:)?([a-z][\w-]*)(?:\s+([\s\S]*))?$/.exec(text.trim());
	if (command) {
		const [, prefix, skill, query] = command;
		if (prefix || skill === "ask-matt" || skill === "ask-agent" || WORK_SKILLS.has(skill) || DELIBERATE_SKILLS.has(skill) || PLANNING_SKILLS.has(skill)) {
			return { text: query ?? "", skill, hasImages };
		}
	}
	return { text, hasImages };
}
export function explicitIntent({ text, skill }: UserTurn, previousLane: Lane | null, assistantExcerpt?: string): Classification | undefined {
	const trimmed = text.trim();
	const decisionOutput = DECISION_OUTPUT_RE.test(trimmed);
	if (!decisionOutput && (COMPRESSION_ONLY_RE.test(trimmed) || FORMAT_ONLY_RE.test(trimmed) || NOTES_ONLY_RE.test(trimmed))) {
		return { intent: "quick_qa", complexity: "low", source: "explicit" };
	}
	const inInterview = previousLane === "deliberate" && !skill;
	const reply = inInterview ? trimmed.replace(/^(?:好[的]?|行|可以)[，,、。！!\s]+/, "") : trimmed;
	const defer = DEFER_IMPLEMENTATION_RE.test(trimmed);
	if (inInterview && defer) {
		return { intent: "continue", complexity: "high", source: "explicit" };
	}
	const directCode = inInterview && !decisionOutput && !/[?？]$/.test(reply) &&
		(AGREED_EXECUTION_RE.test(reply) || DECIDED_EXECUTION_RE.test(reply) || DIRECT_CODE_REQUEST_RE.test(reply));
	if (!defer && (EXECUTE_NOW_RE.test(reply) || directCode)) {
		return { intent: "code", complexity: "medium", source: "explicit" };
	}
	if (skill && decisionOutput) return { intent: "deliberate", complexity: "high", source: "explicit" };
	if ((skill === "ask-matt" || skill === "ask-agent") && (!trimmed || (SKILL_NAV_RE.test(trimmed) && !ADDITIONAL_DELIVERABLE_RE.test(trimmed)))) {
		return { intent: "plan", complexity: "medium", source: "explicit" };
	}
	if (skill && (DELIBERATE_SKILLS.has(skill) || DELIBERATE_RE.test(trimmed))) return { intent: "deliberate", complexity: "high", source: "explicit" };
	if (skill && PLANNING_SKILLS.has(skill) && !trimmed) return { intent: "plan", complexity: "medium", source: "explicit" };
	if (inInterview && (ASK_MORE_RE.test(reply) || DELIBERATE_FOLLOWUP_RE.test(reply) || REFERENTIAL_REPLY_RE.test(reply) ||
		(assistantExcerpt && ASKED_OPTION_RE.test(assistantExcerpt) && ANSWER_TO_QUESTION_RE.test(reply)))) {
		return { intent: "continue", complexity: "high", source: "explicit" };
	}
}
export function findSkillPurpose(pi: ExtensionAPI, skillName: string | undefined): string | undefined {
	if (!skillName) return undefined;
	try {
		return pi.getCommands().find((command) =>
			command.source === "skill" && command.name === `skill:${skillName}`)?.description;
	} catch {
		return undefined;
	}
}

export const SKILL_STAGES: Readonly<Record<string, Lane>> = Object.freeze({
	"implement": "code", "implement-spec": "code", "tdd": "code", "prototype": "code",
	"code-review": "review_debug", "diagnosing-bugs": "review_debug", "systematic-debugging": "review_debug",
	"to-tickets": "plan", "handoff": "plan", "writing-plans": "plan", "triage": "plan",
	"research": "explore", "wait-what": "quick_qa", "setup-ask": "plan",
});

// Match a declared command or an explicit request to use a known skill, not quoted prose.
export function bindSkill(turn: UserTurn, pi: ExtensionAPI, prior: RouterState | undefined, plugins: readonly FusionPlugin[]) {
	const text = turn.text.trim();
	const invoke = /^(?:\/(?:skill:)?|(?:请|麻烦|帮我|接下来|这次|please\s+)*\s*(?:使用|用|调用|运行|use\s+|invoke\s+)\s*(?:技能\s*|skill\s+)?\/?(?:skill:)?)([a-z][\w-]*)(?=$|[\s,，:：。]|[\u4e00-\u9fff])/i.exec(text);
	const known = (s: string) => s === 'ask-matt' || s === 'ask-agent' || DELIBERATE_SKILLS.has(s) || PLANNING_SKILLS.has(s) ||
		Object.hasOwn(SKILL_STAGES, s) || plugins.some(p => p.skills && Object.hasOwn(p.skills, s));
	let name = turn.skill;
	if (!name && invoke) {
		const candidate = invoke[1].toLowerCase();
		if (known(candidate) || findSkillPurpose(pi, candidate)) name = candidate;
	}
	const previous = typeof prior === 'object' ? prior?.skill : undefined;
	const inherited = !name && !!previous && !NEW_TASK_RE.test(text) && !EXECUTE_NOW_RE.test(text) &&
		!DIRECT_CODE_REQUEST_RE.test(text) && (DELIBERATE_FOLLOWUP_RE.test(text) || REFERENTIAL_REPLY_RE.test(text) || ASK_MORE_RE.test(text) || CONTINUE_RE.test(text) && text.length < 28);
	if (inherited) name = previous;
	if (!name || !/^[\w.-]{1,100}$/.test(name)) return {};
	const purpose = findSkillPurpose(pi, name);
	const skillName = name;
	const next = { ...turn, skill: name, text: !turn.skill && invoke ? text.slice(invoke[0].length).trim() : text };
	// Inheriting a skill is context, not a second invocation or an implementation grant.
	const configured = plugins.find(p => p.skills && Object.hasOwn(p.skills, skillName))?.skills?.[name];
	const stage = configured ?? (Object.hasOwn(SKILL_STAGES,name) ? SKILL_STAGES[name] : undefined) ??
		(/code review|regression audit|审查代码|代码审查|故障诊断/i.test(purpose ?? '') ? 'review_debug' :
		 /interview|trade[- ]?offs|访谈|权衡/i.test(purpose ?? '') ? 'deliberate' : undefined);
	return { name, next: inherited ? turn : next, purpose, stage: inherited ? undefined : stage };
}

export function skillDecision(c: Classification, stage: Lane | undefined, turn: UserTurn): Classification {
	if (!stage || (c.source === 'explicit' && c.intent === 'deliberate')) return c;
	const defer = DEFER_IMPLEMENTATION_RE.test(turn.text) || /(?:只讨论|仅讨论|先讨论|不要执行|do not implement|discussion only)/i.test(turn.text);
	const intent = stage === 'code' && defer ? 'plan' : stage;
	return { ...c, intent, complexity: intent === 'deliberate' ? 'high' : c.complexity === 'low' && intent !== 'quick_qa' ? 'medium' : c.complexity };
}

// Passive use is a hint for the next effort decision, never a command or authorization.
export function detectPassiveSkill(pi: ExtensionAPI, messages: readonly Message[]): string | undefined {
	const succeeded = new Set<string>();
	for (let i = messages.length - 1; i >= Math.max(0,messages.length - 48); i--) {
		const m = messages[i];
		if (m.role === "user") break;
		if (m.role === "toolResult" && m.toolName === "read" && !m.isError) succeeded.add(m.toolCallId);
		if (m.role !== "assistant" || m.stopReason !== "toolUse") continue;
		for (const call of m.content) {
			if (call.type !== "toolCall" || call.name !== "read" || !succeeded.has(call.id)) continue;
			const path = call.arguments?.path;
			const match = typeof path === "string" && /(?:^|\/)skills\/(?:[\w.-]+\/)*([\w.-]{1,100})\/SKILL\.md$/.exec(path);
			if (match && findSkillPurpose(pi, match[1])) return match[1];
		}
	}
}
