import { type ModelThinkingLevel } from "@earendil-works/pi-ai";
import { type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type Lane, type Phase, type RouteSource, type AstraPlanRuntimeState, type RouteRequest, type Route, type Classification } from "./contracts.ts";
import { ASTRA, TERRA, LUNA, MODEL_LABELS } from "./catalog.ts";
import { fitsContext, availableSubscriptionModels, supportsImages, pick } from "./transport.ts";
import { DELIBERATE_SKILLS, ROUTE_REASONS, CACHE_STICKY_THRESHOLD, strongestEffort, GROK_REQUEST_RE, SCOPED_WORK_RE, BROAD_SCOPE_RE } from "./policy.ts";
import { explicitIntent, bindSkill, skillDecision, detectPassiveSkill } from "./skills.ts";
import { isSuccessfulAssistant, requestsGrok, recentUserTurns, previousBeforeOverrides, laneFromModel, readRouterState, nextRouterState } from "./messages.ts";
import { heuristicClassify, classifyRequest, reconcileTask } from "./local.ts";
import { adaptStep } from "./adaptive.ts";
import { effortForTask, stickyPreviousRoute, selectRoute } from "./selection.ts";
import { defaultWorkingId, resumeRoute, routeRetry } from "./retry.ts";
import { readAstraPlanState, resolveAstraPlanRoute, DEFAULT_ASTRAPLAN_STATE } from "./astraplan.ts";
import { assess } from "./engine.ts";

export function pickRequestedGrok(request: RouteRequest, ctx: ExtensionContext, estTokens: number): Route {
	const turn = recentUserTurns(request.messages).current;
	const task = { ...turn, text: turn.text.trim().replace(GROK_REQUEST_RE, "").trim() };
	const level = effortForTask(request.thinkingLevel, heuristicClassify(task, null), task.text);
	const route = pick(ctx, TERRA, estTokens, level);
	return {
		...route,
		routeReason: `Grok 不在订阅路由范围；改用 ${MODEL_LABELS[route.model.id]} 提供第二视角`,
		audit: { source: "grok_redirect", intent: "explore", complexity: "medium" },
	};
}
export function resolveRoute(request: RouteRequest, ctx: ExtensionContext, pi: ExtensionAPI, estTokens: number, preview: true, astraPlanFallback?: AstraPlanRuntimeState): Route;
export function resolveRoute(request: RouteRequest, ctx: ExtensionContext, pi: ExtensionAPI, estTokens: number, preview?: false, astraPlanFallback?: AstraPlanRuntimeState): Route | Promise<Route>;
export function resolveRoute(request: RouteRequest, ctx: ExtensionContext, pi: ExtensionAPI, estTokens: number, preview = false, astraPlanFallback: AstraPlanRuntimeState = DEFAULT_ASTRAPLAN_STATE): Route | Promise<Route> {
	const routerState = readRouterState(request.state);
	const phase = routerState.phase;
	const preferLow = request.thinkingLevel === "low";
	request = { ...request, thinkingLevel: strongestEffort(request.thinkingLevel) };

	// Summaries and extension calls keep the lightweight model, not a lower effort floor.
	if (request.purpose === "summary" || request.reason === "direct") {
		const route = pick(ctx, LUNA, estTokens, request.thinkingLevel);
		return { ...route, audit: { source: "direct" } };
	}

	// Automatic retry: escalate window on overflow, fail over on 429/repeated 5xx, else stay sticky.
	if (request.reason === "retry") return routeRetry(request, ctx, estTokens, phase);

	if (!preview) request.failures?.clear();

	// AstraPlan mode overrides normal classification & plan→execute handoff continuations.
	const astraPlan = readAstraPlanState(ctx, astraPlanFallback);
	if (astraPlan.phase !== "off") {
		return resolveAstraPlanRoute({ ...astraPlan, phase: astraPlan.phase }, request, ctx, estTokens);
	}

	// Keep direct summaries, provider retries, explicit second opinions and AstraPlan independent.
	const quality = request.autoMode === "performance";
	// Reuse the current turn's model only while the tool output still fits.
	if (request.reason === "continuation") {
		if (request.revision) {
			const {hasImages} = recentUserTurns(request.messages);
			return { ...pick(ctx, ASTRA, estTokens, strongestEffort(request.thinkingLevel, request.previous?.thinkingLevel, "xhigh"), {continuing:true,requireImages:hasImages}),
				routeReason: "独立复核后修订", state: request.state, audit: {source:"continuation"} };
		}
		// The last working request can outlive its assistant message in the folded projection.
		const activeModel = (ctx as { activeModel?: RouteRequest["previous"] extends { model: infer M } | undefined ? M : never }).activeModel;
		const activeThinkingLevel = (ctx as { activeThinkingLevel?: ModelThinkingLevel }).activeThinkingLevel;
		const working = activeModel ? { model: activeModel, thinkingLevel: activeThinkingLevel } : request.previous;
		if (!working) return { ...pick(ctx, defaultWorkingId(request, phase), estTokens, request.thinkingLevel, { continuing: true }), audit: { source: "continuation" } };
		if (quality && !requestsGrok(recentUserTurns(request.messages).current)) {
			request = { ...request, thinkingLevel: strongestEffort(request.thinkingLevel, "high") };
		}
		const base = resumeRoute(request, ctx, estTokens, phase, working);
		return preview ? base : adaptStep({ ...request, previous: working, observedSkill: detectPassiveSkill(pi,request.messages) }, ctx, estTokens, base);
	}

	const turns = recentUserTurns(request.messages);
	const binding = bindSkill(turns.current, pi, request.state, request.plugins ?? []);
	if (binding.next) turns.current = binding.next;
	const { current, previous, previousIndex, assistantExcerpt } = turns;
	if (requestsGrok(current)) {
		const nextPhase: Phase = current.skill && DELIBERATE_SKILLS.has(current.skill) ? "deliberate" : phase;
		return {
			...pickRequestedGrok(request, ctx, estTokens),
			state: nextRouterState(request.state, nextPhase, routerState.lastIntent),
		};
	}
	if (previous && previousIndex !== undefined && requestsGrok(previous)) {
		// A one-turn second opinion must not win the next turn's model stickiness.
		request = { ...request, previous: previousBeforeOverrides(request.messages, previousIndex, ctx) };
	}
	const previousLane: Lane | null = phase === "deliberate"
		? "deliberate"
		: (routerState.lastIntent ?? laneFromModel(request.previous?.model));

	if (quality) request = { ...request, thinkingLevel: strongestEffort(request.thinkingLevel, "high") };
	const fixed = explicitIntent(current, previousLane, assistantExcerpt);
	// A format-only user request is a detour, even when wrapped by a skill.
	if (fixed?.intent === "quick_qa") {
		return {
			...pick(ctx, quality ? ASTRA : LUNA, estTokens, request.thinkingLevel === "medium" ? "low" : request.thinkingLevel, { requireImages: turns.hasImages }),
			state: request.state,
			routeReason: ROUTE_REASONS.quick_qa,
			audit: { source: "explicit", intent: "quick_qa", complexity: "low", ...(binding.name ? { skill: binding.name } : {}) },
		};
	}
	const skillPurpose = binding.purpose;
	if (!current.text.trim() && !current.skill) {
		if (current.hasImages) {
			return {
				...pick(ctx, TERRA, estTokens, request.thinkingLevel, { requireImages: true }),
				state: nextRouterState(request.state, "standard", "explore"),
				routeReason: "视觉/截图理解 (Terra)",
				audit: { source: "image_only", intent: "explore", complexity: "medium" },
			};
		}
		return {
			...pick(ctx, ASTRA, estTokens, request.thinkingLevel),
			state: nextRouterState(request.state, "standard", "code"),
			routeReason: ROUTE_REASONS.code,
			audit: { source: "explicit", intent: "code", complexity: "medium" },
		};
	}

	const decide = (initial: Classification): Route => {
		const classification = skillDecision(reconcileTask(initial, current), binding.stage, current);
		const staysInInterview = phase === "deliberate" && (classification.intent === "continue" ||
			(!current.skill && classification.intent === "code" && fixed?.intent !== "code"));
		const effective = staysInInterview ? { ...classification, intent: "deliberate", complexity: "high" } as const : classification;
		const last = request.messages.findLast(isSuccessfulAssistant);
		const warm = !!last && last.model === request.previous?.model.id && (last.usage?.cacheRead ?? 0) >= CACHE_STICKY_THRESHOLD;
		// A deferred interview may be recognized after skill binding, e.g. “先别改”.
		const priorSkill = staysInInterview && typeof request.state === "object" ? request.state?.skill : undefined;
		const activeSkill = binding.name ?? (priorSkill && /^[\w.-]{1,100}$/.test(priorSkill) ? priorSkill : undefined);
		const decision = assess(request, effective, { ...current, skill: activeSkill }, warm);
		const effort = effortForTask(request.thinkingLevel, effective, current.text);
		const standard = decision.demand.risk === 2 || decision.role === "reviewer" ? strongestEffort(effort, "high") : effort;
		const automatic = quality && effective.complexity === "high" ? "max"
			: quality && (effective.intent === "review_debug" || effective.intent === "plan" || effective.intent === "deliberate" ||
				SCOPED_WORK_RE.test(current.text) || BROAD_SCOPE_RE.test(current.text)) ? strongestEffort(standard, "xhigh") : standard;
		const continuing = staysInInterview || classification.intent === "continue";
		const thinkingLevel = continuing ? strongestEffort(automatic, request.previous?.thinkingLevel)
			: (preferLow || request.autoMode === "fast") && effective.intent === "quick_qa" && effective.complexity === "low" && automatic === "medium" ? "low" : automatic;
		const effortRequest = { ...request, thinkingLevel };
		const stickyInterview = !quality && staysInInterview && request.previous?.model.id !== LUNA
			? stickyPreviousRoute(effortRequest, ctx, estTokens)
			: undefined;
		const route = stickyInterview ?? selectRoute(effective, estTokens, effortRequest, ctx, turns, decision);
		const nextPhase: Phase = staysInInterview || classification.intent === "deliberate" ? "deliberate" : "standard";
		const resolvedIntent: Lane = staysInInterview
			? "deliberate"
			: classification.intent === "continue"
				? (previousLane ?? laneFromModel(route.model) ?? "code")
				: classification.intent;
		const next = nextRouterState(request.state, nextPhase, resolvedIntent);
		const state = typeof next === "object" && next.skill === activeSkill ? next
			: activeSkill ? { phase: nextPhase, lastIntent: resolvedIntent, skill: activeSkill }
			: typeof next === "object" && next.skill ? { phase: nextPhase, lastIntent: resolvedIntent } : next;
		const handoff = phase === "deliberate" && !staysInInterview && classification.intent === "code"
			? "转入实施"
			: route.handoff;
		const source: RouteSource = stickyInterview
			? "sticky"
			: route.audit?.source === "sticky"
				? "sticky"
				: classification.source;
		return {
			...route,
			state,
			routeReason: staysInInterview ? "延续访谈" : ROUTE_REASONS[classification.intent],
			handoff,
			audit: {
				source, decision, ...(activeSkill ? { skill: activeSkill } : {}),
				intent: classification.intent,
				complexity: classification.complexity,
				...(classification.confidence !== undefined ? { confidence: classification.confidence } : {}),
				...(classification.probabilities ? { probabilities: classification.probabilities } : {}),
				...(classification.classifierModel ? { classifierModel: classification.classifierModel } : {}),
				...(classification.latencyMs !== undefined ? { latencyMs: classification.latencyMs } : {}),
				...(classification.fallbackReason ? { fallbackReason: classification.fallbackReason } : {}),
			},
		};
	};

	const local = fixed;
	if (local) return decide(local);
	if (preview) return decide(heuristicClassify(current, previousLane, skillPurpose, "preview"));

	// Skip classification when at most one candidate fits.
	const available = availableSubscriptionModels(ctx);
	if (available.length === 0) {
		throw new Error(`router/auto: No available OpenAI ChatGPT subscription model (${Object.keys(MODEL_LABELS).join(", ")}). Use /login → Sign in with ChatGPT for openai; API keys are not accepted.`);
	}
	const fitting = available.filter((model) =>
		fitsContext(ctx, model, estTokens) && (!turns.hasImages || supportsImages(model)));
	if (available.length === 1 || fitting.length === 1) {
		const fallbackClass = heuristicClassify(current, previousLane, skillPurpose, "single_candidate");
		const decided = decide(fallbackClass);
		return { ...decided, audit: { ...decided.audit, source: "single_candidate" } };
	}

	return classifyRequest(request, ctx, pi, turns, previousLane, estTokens, skillPurpose).then(decide);
}
