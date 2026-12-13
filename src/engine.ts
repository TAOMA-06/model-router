import { type RouteRequest, type Classification, type UserTurn, AXES, type Demand, type Workflow, type Features, type Decision } from "./contracts.ts";
import { ASTRA, type AllowedId, CAPABILITIES } from "./catalog.ts";
import { HIGH_STAKES_RE, MAX_EFFORT_TASK_RE, SCOPED_WORK_RE, BROAD_SCOPE_RE } from "./policy.ts";

// Pure policy: prediction is advisory. No plugin can lower a requirement or grant permissions.
export function assess(request: RouteRequest, c: Classification, turn: UserTurn, warm: boolean): Decision {
	const features: Features = Object.freeze({ mode: request.autoMode ?? "balance", role: request.role ?? "main",
		intent: c.intent, complexity: c.complexity, images: !!turn.hasImages, warm,
		...(turn.skill ? { skill: turn.skill } : {}) });
	const high = c.complexity === "high";
	const scope = BROAD_SCOPE_RE.test(turn.text) || SCOPED_WORK_RE.test(turn.text);
	const impl = c.intent === "code";
	const checking = c.intent === "review_debug";
	const risk = HIGH_STAKES_RE.test(turn.text) || MAX_EFFORT_TASK_RE.test(turn.text);
	const demand: Demand = {
		reasoning: high || c.intent === "deliberate" || features.role === "planner" ? 2 : c.intent === "quick_qa" ? 0 : 1,
		coding: impl ? (scope || high ? 2 : 1) : 0,
		debugging: checking ? (high ? 2 : 1) : 0,
		tools: scope && (impl || checking) ? 2 : impl || checking ? 1 : 0,
		risk: risk ? 2 : scope ? 1 : 0,
		uncertainty: typeof c.confidence === "number" && c.confidence < 0.55 ? 1 : 0,
	};
	function raise(hint?: Partial<Demand>) {
		if (!hint) return;
		for (const axis of AXES) {
			const grade = hint[axis];
			if ((grade === 1 || grade === 2) && grade > demand[axis]) demand[axis] = grade;
		}
	}
	raise(c.demand);
	for (const plugin of request.plugins ?? []) raise(plugin.demand?.(features));
	const critical = demand.risk === 2 || (scope && high);
	const eligible = request.reviewsEnabled !== false && features.role === "main" && (impl || checking) && features.mode !== "fast";
	const workflow: Workflow = !eligible ? "single"
		: features.mode === "performance" && critical ? "critique"
		: critical || demand.uncertainty === 2 && scope ? "cascade" : "single";
	const proposal = Object.freeze({ ...features, demand: Object.freeze(demand), workflow });
	if (workflow !== "single" && request.plugins?.some(p => p.allowReview?.(proposal) === false)) {
		return Object.freeze({ ...proposal, workflow: "single" });
	}
	return proposal;
}

export function sufficient(id: AllowedId, d: Demand): boolean {
	const m = CAPABILITIES[id];
	return m.reasoning >= d.reasoning && m.coding >= d.coding && m.debugging >= d.debugging && m.tools >= d.tools &&
		(d.risk < 2 || id === ASTRA);
}
