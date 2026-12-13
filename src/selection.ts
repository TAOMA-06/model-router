import { type ModelThinkingLevel } from "@earendil-works/pi-ai";
import { type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type RouterEffort, type RouteRequest, type Route, type Classification, type RecentTurns, type Decision } from "./contracts.ts";
import { ASTRA, SOL, TERRA, LUNA, type AllowedId } from "./catalog.ts";
import { isAllowedModel, getSubscriptionModel, fitsContext, pick } from "./transport.ts";
import { CACHE_STICKY_THRESHOLD, LARGE_CACHE_STICKY_THRESHOLD, WARM_SWITCH_CONFIDENCE, LARGE_CACHE_SWITCH_CONFIDENCE, strongestEffort, REVIEW_RE, MAX_EFFORT_TASK_RE, CODE_RE, SCOPED_WORK_RE, BROAD_SCOPE_RE } from "./policy.ts";
import { sufficient } from "./engine.ts";

export function effortForTask(requested: ModelThinkingLevel, classification: Classification, text: string): RouterEffort {
	const extreme = classification.maxEffort || (classification.complexity === "high" && MAX_EFFORT_TASK_RE.test(text));
	if (extreme) return strongestEffort(requested, "max");
	if (classification.complexity === "high" || classification.intent === "deliberate") {
		return strongestEffort(requested, "xhigh");
	}
	if (classification.intent === "plan" || classification.intent === "review_debug" ||
		(classification.intent === "code" && (BROAD_SCOPE_RE.test(text) || SCOPED_WORK_RE.test(text)))) {
		return strongestEffort(requested, "high");
	}
	return strongestEffort(requested, "medium");
}

export function stickyPreviousRoute(request: RouteRequest, ctx: ExtensionContext, estTokens: number): Route | undefined {
	const previous = request.previous;
	if (!isAllowedModel(previous?.model)) return undefined;
	const model = getSubscriptionModel(ctx, previous.model.id);
	if (!model || !fitsContext(ctx, model, estTokens)) return undefined;
	return {
		model,
		thinkingLevel: request.thinkingLevel,
		audit: { source: "sticky" },
	};
}

export function selectRoute(
	classification: Classification,
	estTokens: number,
	request: RouteRequest,
	ctx: ExtensionContext,
	turns: RecentTurns,
	decision: Decision,
): Route {
	const keepWarmSticky = (allowFromLuna = false): Route | undefined => {
		if (estTokens < CACHE_STICKY_THRESHOLD) return undefined;
		if (!allowFromLuna && request.previous?.model?.id === LUNA) return undefined;
		const sticky = stickyPreviousRoute(request, ctx, estTokens);
		return sticky && sufficient(sticky.model.id, decision.demand) ? sticky : undefined;
	};
	const choose = (id: AllowedId) =>
		pick(ctx, id, estTokens, request.thinkingLevel, { requireImages: turns.hasImages });

	const { intent, complexity, confidence } = classification;
	const hasConfidence = typeof confidence === "number" && Number.isFinite(confidence);
	// A mode is a preference, not a new model pool. pick() still owns eligibility and headroom.
	if (!sufficient(SOL, decision.demand) && intent !== "continue") return choose(ASTRA);
	if (request.autoMode === "performance") {
		return choose(turns.hasImages && intent !== "code" && complexity !== "high" ? TERRA : ASTRA);
	}
	if (request.autoMode === "fast" && complexity !== "high" && !turns.hasImages && intent !== "continue") {
		if (intent === "quick_qa") return choose(LUNA);
		if (intent === "code" && request.thinkingLevel === "medium") return choose(SOL);
	}


	if (intent === "continue") {
		const prevIsLuna = request.previous?.model?.id === LUNA;
		const lunaUnsafe = prevIsLuna && (
			complexity !== "low" ||
			turns.recentToolErrors > 0 ||
			CODE_RE.test(turns.current.text) ||
			REVIEW_RE.test(turns.current.text)
		);
		if (!lunaUnsafe) {
			const sticky = stickyPreviousRoute(request, ctx, estTokens);
			if (sticky) return sticky;
		}
		return choose(SOL);
	}

	// Bidirectional warm-cache guard: avoid breaking a warm/large prompt cache on a low-confidence switch.
	if (classification.source === "classifier" && hasConfidence && complexity !== "high" && !turns.hasImages) {
		const isLargeCache = estTokens >= LARGE_CACHE_STICKY_THRESHOLD;
		const threshold = isLargeCache ? LARGE_CACHE_SWITCH_CONFIDENCE : WARM_SWITCH_CONFIDENCE;
		if (estTokens >= CACHE_STICKY_THRESHOLD && confidence < threshold && intent !== "deliberate") {
			const warm = keepWarmSticky(false);
			if (warm) return warm;
		}
	}

	if (intent === "deliberate") return choose(ASTRA);
	// Use measured cached input when available; never infer a cache hit from thread length alone.
	if (decision.warm && !turns.hasImages && complexity !== "high") {
		const incumbent = keepWarmSticky(true);
		if (incumbent) return incumbent;
	}
	if (intent === "code" && !turns.hasImages && classification.demand?.coding !== undefined &&
		classification.demand.tools !== undefined && classification.demand.risk === 0 && decision.demand.uncertainty === 0 &&
		!decision.skill && request.thinkingLevel === "medium" && (confidence ?? 0) >= 0.75) return choose(SOL);
	if (intent === "quick_qa" && !turns.hasImages) return keepWarmSticky(true) ?? choose(LUNA);
	if (complexity === "high") return choose(ASTRA);
	if (turns.hasImages && intent !== "code") return choose(TERRA);
	if (intent === "code" && complexity === "low") return keepWarmSticky(false) ?? choose(SOL);
	if (intent === "explore") return choose(TERRA);
	return choose(ASTRA);
}
