import { isRetryableAssistantError } from "@earendil-works/pi-ai/compat";
import { type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type Phase, type RouteRequest, type Route } from "./contracts.ts";
import { ASTRA, TERRA, type AllowedId, CANDIDATES, DELIBERATE_CHAIN } from "./catalog.ts";
import { isAllowedModel, getSubscriptionModel, pick } from "./transport.ts";
import { strongestEffort } from "./policy.ts";
import { requestsGrok, recentUserTurns } from "./messages.ts";

export const DAYBREAK_ERR_RE =
	/\bdaybreak\b|cybersecurity|safety\s+(?:policy|classifier|filter|block|refusal)|content_policy_violation|usage\s+polic(?:y|ies)|request\s+was\s+rejected\s+as\s+a\s+result\s+of\s+our\s+safety/i;
export const DAYBREAK_GUIDANCE =
	"OpenAI 安全策略拒绝了本次请求（Daybreak）。自动重试已停止，请核对请求与适用政策。";
export const OVERFLOW_ERR_RE = /context|too long|maximum context|token limit|exceed/i;
export const THROTTLE_ERR_RE = /\b429\b|rate.?limit|quota/i;
export const TRANSIENT_ERR_RE =
	/\b(429|500|502|503|504)\b|rate.?limit|overloaded|quota|temporarily unavailable/i;

export function defaultWorkingId(request: RouteRequest, _phase: Phase): AllowedId {
	if (requestsGrok(recentUserTurns(request.messages).current)) return TERRA;
	return ASTRA;
}

export function resumeRoute(
	request: RouteRequest,
	ctx: ExtensionContext,
	estTokens: number,
	phase: Phase,
	{ model, thinkingLevel: previousLevel }: NonNullable<RouteRequest["previous"]>,
): Route {
	const level = strongestEffort(request.thinkingLevel, previousLevel);
	const route = pick(ctx, isAllowedModel(model) ? model.id : defaultWorkingId(request, phase), estTokens, level, { continuing: true, requireImages: recentUserTurns(request.messages).hasImages });
	return { ...route, audit: { source: "continuation" } };
}

// One retry budget per installed extension, never keyed by message contents.
export function nextConsecutiveFailureCount(request: RouteRequest, id: AllowedId): number {
	if (typeof request.consecutiveFailures === "number") return request.consecutiveFailures;
	const count = (request.failures?.get(id) ?? 0) + 1;
	request.failures?.set(id, count);
	return count;
}

export function routeRetry(request: RouteRequest, ctx: ExtensionContext, estTokens: number, phase: Phase): Route {
	const failed = request.failed;
	if (failed && isAllowedModel(failed.model)) {
		const { id } = failed.model;
		const level = strongestEffort(request.thinkingLevel, failed.thinkingLevel);
		const errorMessage = failed.message.errorMessage ?? "";
		if (DAYBREAK_ERR_RE.test(errorMessage)) {
			try {
				if (ctx.mode === "tui") ctx.ui.notify(DAYBREAK_GUIDANCE, "warning");
			} catch {}
			throw new Error(`router/auto: ${DAYBREAK_GUIDANCE}`);
		}
		const throttled = THROTTLE_ERR_RE.test(errorMessage);
		const overflowed = !throttled && OVERFLOW_ERR_RE.test(errorMessage);
		const isTransientError = TRANSIENT_ERR_RE.test(errorMessage) || isRetryableAssistantError(failed.message);
		const failures = isTransientError && !throttled && !overflowed
			? nextConsecutiveFailureCount(request, id)
			: (request.consecutiveFailures ?? 1);
		const transient = isTransientError && failures >= 2;
		const cause = throttled ? "限流或配额" : overflowed ? "上下文溢出" : transient ? "服务暂不可用" : undefined;
		if (cause) {
			const deliberate = phase === "deliberate" && !requestsGrok(recentUserTurns(request.messages).current);
			const index = DELIBERATE_CHAIN.indexOf(id);
			// Walk the deliberation chain forward, then retain the last failure when
			// configured. Only backtrack if there is no later configured candidate and
			// the last model itself is gone, so failover never strands a usable account.
			const earlier = deliberate && !getSubscriptionModel(ctx, id) ? DELIBERATE_CHAIN.slice(0, index) : [];
			const candidates = deliberate && !overflowed
				? [...DELIBERATE_CHAIN.slice(index + 1), id, ...earlier]
				: [...CANDIDATES[id].filter((candidate) => candidate !== id), id];
			const route = pick(ctx, id, estTokens, level, { candidates, from: id, cause, afterOverflow: overflowed });
			return { ...route, audit: { source: "retry" } };
		}
	}
	const previous = failed ?? request.previous;
	if (previous) {
		const route = resumeRoute(request, ctx, estTokens, phase, previous);
		return { ...route, audit: { source: "retry" } };
	}
	const route = pick(ctx, defaultWorkingId(request, phase), estTokens, request.thinkingLevel);
	return { ...route, audit: { source: "retry" } };
}
