import { type ModelThinkingLevel } from "@earendil-works/pi-ai";
import { type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type AstraPlanPhase, type AstraPlanExecTarget, type AstraPlanRuntimeState, type RouteRequest, type Route } from "./contracts.ts";
import { ASTRA, SOL } from "./catalog.ts";
import { pick } from "./transport.ts";
import { strongestEffort, REVIEW_RE, HIGH_STAKES_RE } from "./policy.ts";
import { recentUserTurns } from "./messages.ts";

export const ASTRAPLAN_ENTRY_TYPE = "astraplan-mode";
export const ASTRAPLAN_EVENT = "astraplan:mode";
export function parseAstraPlanPhase(value: unknown): AstraPlanPhase | undefined {
	return value === "plan" || value === "execute" || value === "off" ? value : undefined;
}

export function parseAstraPlanExecTarget(value: unknown): AstraPlanExecTarget {
	return value === "sol" ? "sol" : "astra";
}

export function readAstraPlanState(ctx: ExtensionContext, fallback: AstraPlanRuntimeState): AstraPlanRuntimeState {
	try {
		const branch = (ctx as { sessionManager?: { getBranch?: () => readonly unknown[] } }).sessionManager?.getBranch?.();
		if (Array.isArray(branch)) {
			for (let i = branch.length - 1; i >= 0; i--) {
				const entry = branch[i] as { type?: unknown; customType?: unknown; data?: { phase?: unknown; execTarget?: unknown } } | undefined;
				if (entry?.type === "custom" && entry.customType === ASTRAPLAN_ENTRY_TYPE) {
					return {
						phase: parseAstraPlanPhase(entry.data?.phase) ?? "off",
						execTarget: parseAstraPlanExecTarget(entry.data?.execTarget),
					};
				}
			}
		}
	} catch {}
	return fallback;
}

export function resolveAstraPlanRoute(
	astraPlan: AstraPlanRuntimeState & { phase: Exclude<AstraPlanPhase, "off"> },
	request: RouteRequest,
	ctx: ExtensionContext,
	estTokens: number,
): Route {
	const turns = recentUserTurns(request.messages);
	const continuing = request.reason === "continuation";
	const opts = { continuing, requireImages: turns.hasImages };
	if (astraPlan.phase === "plan") {
		const level = strongestEffort(request.thinkingLevel, "xhigh");
		return {
			...pick(ctx, ASTRA, estTokens, level, opts),
			state: request.state,
			routeReason: "AstraPlan 规划 (Astra:xhigh)",
			audit: { source: "astraplan", intent: "plan", complexity: "high" },
		};
	}
	const activeModel = (ctx as { activeModel?: RouteRequest["previous"] extends { model: infer M } | undefined ? M : never }).activeModel;
	const activeLevel = (ctx as { activeThinkingLevel?: ModelThinkingLevel }).activeThinkingLevel;
	const prevId = activeModel?.id ?? request.previous?.model.id;
	const prevLevel = activeLevel ?? request.previous?.thinkingLevel;
	const needsEscalation =
		continuing && turns.recentToolErrors >= 2 ||
		(request.reason === "user" && (HIGH_STAKES_RE.test(turns.current.text) || REVIEW_RE.test(turns.current.text)));
	if (needsEscalation) {
		const level = strongestEffort(request.thinkingLevel, "xhigh");
		const route = pick(ctx, ASTRA, estTokens, level, opts);
		return {
			...route,
			state: request.state,
			routeReason: "AstraPlan 复核/排障",
			handoff:
				prevId && prevId !== ASTRA && route.model.id === ASTRA
					? "Sol→Astra（复核/排障）"
					: prevLevel === "medium" && route.model.id === ASTRA
						? "Astra(medium→xhigh)（复核/排障）"
						: route.handoff,
			audit: { source: "astraplan", intent: "review_debug", complexity: "high" },
		};
	}
	if (astraPlan.execTarget === "sol") {
		const level = strongestEffort(request.thinkingLevel, "medium");
		const route = pick(ctx, SOL, estTokens, level, opts);
		return {
			...route,
			state: request.state,
			routeReason: "AstraPlan 执行 (Sol)",
			handoff: prevId === ASTRA && route.model.id === SOL ? "Astra→Sol（开始执行计划）" : route.handoff,
			audit: { source: "astraplan", intent: "code", complexity: "medium" },
		};
	}
	// Prefer the same model. Subscription effort changes do not guarantee a prefix hit.
	const level = strongestEffort(request.thinkingLevel, "medium");
	const route = pick(ctx, ASTRA, estTokens, level, opts);
	return {
		...route,
		state: request.state,
		routeReason: `AstraPlan 执行 (Astra:${level})`,
		handoff:
			prevId === ASTRA && prevLevel && prevLevel !== level && route.model.id === ASTRA
				? `Astra(${prevLevel}→${level})（同模执行·保缓存）`
				: route.handoff,
		audit: { source: "astraplan", intent: "code", complexity: "medium" },
	};
}

export const DEFAULT_ASTRAPLAN_STATE: AstraPlanRuntimeState = { phase: "off", execTarget: "astra" };
