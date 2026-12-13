import { appendFile, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { SettingsManager, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type RouterState, type AstraPlanRuntimeState, AUTO_MODES, type AutoMode, MODE_ENTRY, type RouteRequest, type Route, type FusionOptions } from "./contracts.ts";
import { type AllowedId } from "./catalog.ts";
import { modelKey, estimateContextTokens, type SizingContext } from "./transport.ts";
import { strongestEffort } from "./policy.ts";
import { recentUserTurns } from "./messages.ts";
import { DAYBREAK_ERR_RE, DAYBREAK_GUIDANCE } from "./retry.ts";
import { taskContextBudget } from "./budget.ts";
import { ASTRAPLAN_EVENT, parseAstraPlanPhase, parseAstraPlanExecTarget, readAstraPlanState, DEFAULT_ASTRAPLAN_STATE } from "./astraplan.ts";
import { resolveRoute } from "./router.ts";
import { reviewSession } from "./review.ts";

export const MODE_LABELS = {
	fast: "速度优先 · 常规任务首选轻量模型，难题仍升级",
	balance: "平衡成本与质量 · 按复杂度和上下文选模",
	performance: "质量优先 · 首选 Astra，复杂任务加强推理",
};

export function branchMode(ctx: ExtensionContext): AutoMode {
	const entry = ctx.sessionManager?.getBranch?.().findLast(e => e.type === "custom" && e.customType === MODE_ENTRY);
	const saved = entry?.type === "custom" ? entry.data : undefined;
	return AUTO_MODES.find(mode => mode === saved) ?? "balance";
}
export const ROUTED_EVENT = "virtual-router:routed";
export const STATUS_KEY = "virtual-router";
export const BUDGET_STATUS_KEY = "virtual-router-budget";
export function writeAuditLog(entry: Record<string, unknown>): void {
	if (process.env.PI_ROUTER_AUDIT_LOG === "0" || process.env.PI_OFFLINE === "1") return;
	const day = new Date().toISOString().slice(0, 10);
	const logDir = join(process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent"), "logs");
	const logPath = join(logDir, `router-decisions-${day}.jsonl`);
	void mkdir(logDir, { recursive: true, mode: 0o700 })
		.then(() => appendFile(logPath, `${JSON.stringify(entry)}\n`, { encoding: "utf8", mode: 0o600 }))
		.catch(() => {});
}
export function installFusion(pi: ExtensionAPI, options: FusionOptions) {
	const failures = new Map<AllowedId, number>();
	const plugins = options.plugins ?? [];
	const role = options.role ?? (process.env.PI_SUBAGENT_CHILD === "1" ? "worker" : "main");
	const reviewAllowed = options.reviews !== false && process.env.PI_FUSION_REVIEWS !== "0" && role === "main" && process.env.PI_SUBAGENT_CHILD !== "1";
	const defaultReviews = reviewAllowed && (options.reviews === true || process.env.PI_FUSION_REVIEWS === "1");
	let reviewsEnabled = defaultReviews;
	const review = reviewSession(pi, reviewAllowed);
	pi.on("session_shutdown", () => review.reset());
	pi.on("agent_start", () => review.reset());
	pi.on("agent_settled", () => review.reset());
	let autoMode: AutoMode = "balance";
	const changeMode = (mode: AutoMode, ctx: ExtensionContext) => {
		if (mode !== autoMode) {
			pi.appendEntry(MODE_ENTRY, mode);
			autoMode = mode;
		}
		const active = ctx.model?.provider === "router" && ctx.model.id === "auto";
		ctx.ui.notify(`Auto · ${mode}｜${MODE_LABELS[mode]}｜额外复核${reviewsEnabled ? "开" : "关"}${active ? "" : "（手选模型不变，切回 router/auto 后生效）"}`, "info");
	};
	pi.registerCommand?.("auto", {
		description: "自动选模档位：fast / balance / performance（1 / 2 / 3），status 查看档位，review on|off 管理额外复核",
		getArgumentCompletions: prefix => [...AUTO_MODES, "status", "review status", "review on", "review off"].filter(m => m.startsWith(prefix)).map(value => ({ value, label: value })),
		async handler(args, ctx) {
			const arg = args.trim().toLowerCase();
			if (arg === "review" || arg === "review status" || arg === "review on" || arg === "review off") {
				if (arg === "review on" && !reviewAllowed) return ctx.ui.notify("当前配置或子任务禁止额外复核。", "warning");
				if (arg === "review on" || arg === "review off") {
					reviewsEnabled = arg === "review on";
					if (!reviewsEnabled) review.reset();
				}
				return ctx.ui.notify(reviewsEnabled ? "当次会话额外复核已开启，可能消耗订阅额度。" : "当次会话额外复核已关闭。", "info");
			}
			if (!arg && ctx.hasUI && ctx.mode === "tui") {
				const options = AUTO_MODES.map((m, i) => `${i + 1}. ${m} ｜${MODE_LABELS[m]}`);
				const selected = await ctx.ui.select(`自动选模 · 当前 ${autoMode}`, options);
				const mode = selected && AUTO_MODES[options.indexOf(selected)];
				if (mode) changeMode(mode, ctx);
				return;
			}
			if (!arg || arg === "status") return changeMode(autoMode, ctx);
			const mode = AUTO_MODES.find((m, i) => m === arg || String(i + 1) === arg);
			if (!mode) return ctx.ui.notify("用法：/auto fast|balance|performance|1|2|3|status 或 /auto review on|off|status", "warning");
			changeMode(mode, ctx);
		},
	});
	for (const mode of AUTO_MODES) {
		pi.registerCommand?.(mode, {
			description: `Auto · ${MODE_LABELS[mode]}`,
			async handler(args, ctx) {
				if (args.trim()) return ctx.ui.notify(`用法：/${mode}（无需参数）`, "warning");
				changeMode(mode, ctx);
			},
		});
	}
	let astraPlanState: AstraPlanRuntimeState = { phase: "off", execTarget: "astra" };
	if (typeof pi.events?.on === "function") {
		pi.events.on(ASTRAPLAN_EVENT, (payload: unknown) => {
			const data = payload as { phase?: unknown; execTarget?: unknown } | undefined;
			const nextPhase = parseAstraPlanPhase(data?.phase);
			if (nextPhase) {
				astraPlanState = {
					phase: nextPhase,
					execTarget: data?.execTarget !== undefined ? parseAstraPlanExecTarget(data.execTarget) : astraPlanState.execTarget,
				};
			}
		});
	}
	const clearHandoff = (_event: unknown, ctx: ExtensionContext): void => {
		try {
			if (ctx.mode === "tui") ctx.ui.setStatus(STATUS_KEY, undefined);
		} catch {}
	};
	const clearRouteStatus = (event: unknown, ctx: ExtensionContext): void => {
		clearHandoff(event, ctx);
		try {
			if (ctx.mode === "tui") ctx.ui.setStatus(BUDGET_STATUS_KEY, undefined);
		} catch {}
	};
	const resetSessionState = (event: unknown, ctx: ExtensionContext): void => {
		review.reset();
		failures.clear();
		autoMode = branchMode(ctx);
		astraPlanState = readAstraPlanState(ctx, DEFAULT_ASTRAPLAN_STATE);
		clearRouteStatus(event, ctx);
	};
	pi.on("session_start", (event, ctx) => {
		reviewsEnabled = defaultReviews;
		resetSessionState(event, ctx);
	});
	pi.on("session_tree", resetSessionState);
	pi.on("model_select", (event,ctx) => { review.reset(); clearRouteStatus(event,ctx); });
	pi.on("turn_end", async (event, ctx) => {
		const msg = (event as { message?: { role?: string; stopReason?: string; errorMessage?: string } })?.message;
		if (msg?.role === "assistant" && msg.stopReason === "error" && typeof msg.errorMessage === "string" && DAYBREAK_ERR_RE.test(msg.errorMessage)) {
			try {
				if (ctx.mode === "tui") ctx.ui.notify(DAYBREAK_GUIDANCE, "warning");
			} catch {}
		}
		return review.finish(event,ctx);
	});

	const virtualDef = {
		provider: "router",
		id: "auto",
		name: "Auto (OpenAI Subscription · 4 Models)",
		thinkingLevels: ["low", "medium", "high", "xhigh", "max"] as const,
		contextWindow: 272_000,
		maxTokens: 128_000,
		preview(request: RouteRequest, ctx: ExtensionContext) {
			// Keep the Model-shaped forecast ABI, without modifying the catalog entry.
			try {
				const estTokens = request.contextTokens ?? estimateContextTokens(request.messages);
				const sizing: SizingContext = Object.create(ctx);
				sizing.sizingOnly = true;
				const { model } = resolveRoute({ ...request, autoMode, plugins, role, reviewsEnabled, revision: review.revising() }, sizing, pi, estTokens, true, astraPlanState);
				return { ...model, contextBudget: taskContextBudget(request, ctx, pi) };
			} catch {
				return undefined; // No viable local candidate; the actual route reports any error.
			}
		},
		async route(request: RouteRequest, ctx: ExtensionContext) {
			// Stock Pi 1.9.1 / /reload may omit `ctx.getCompactionSettings`.
			if (typeof (ctx as { getCompactionSettings?: unknown }).getCompactionSettings !== "function") {
				const { compaction } = pi.getSettings();
				const selected = compaction?.modelOverrides?.[modelKey(request.model)];
				const settings = SettingsManager.inMemory({ compaction: { ...compaction, ...selected } });
				ctx = Object.create(ctx, { getCompactionSettings: { value: (model: Route["model"]) => settings.getCompactionSettings(model) } });
			}
			const estTokens = request.contextTokens ?? estimateContextTokens(request.messages);
			const contextBudget = taskContextBudget(request, ctx, pi);
			const mode = autoMode;
			const route = await resolveRoute({ ...request, autoMode: mode, plugins, role, reviewsEnabled, failures, revision: review.revising() }, ctx, pi, estTokens, false, astraPlanState);
			const thinkingLevel = route.thinkingLevel === "low" ? "low" : strongestEffort(route.thinkingLevel);
			const resolved = { ...route, thinkingLevel, contextBudget };
			const publish = () => {
				if (request.reason === "user") clearHandoff(undefined, ctx);
				const routeReason = resolved.handoff ?? resolved.routeReason;
				try {
					if (ctx.mode === "tui") {
						if (routeReason) ctx.ui.setStatus(STATUS_KEY, routeReason);
						ctx.ui.setStatus(BUDGET_STATUS_KEY, `上下文预算 ${contextBudget / 1_000}K`);
					}
				} catch {}
				const audit = resolved.audit;
				review.commit(request.reason, reviewsEnabled ? audit?.decision?.workflow : "single");
				if (audit?.decision) for (const plugin of plugins) {
					try { plugin.onDecision?.(audit.decision); }
					catch { ctx.ui.notify(`Fusion observer failed: ${plugin.name}`, "warning"); }
				}
				try {
					pi.events.emit(ROUTED_EVENT, {
						autoMode: mode,
						...(audit?.decision ? {fusion:audit.decision} : {}),
						virtualProvider: request.model.provider,
						virtualId: request.model.id,
						provider: resolved.model.provider,
						model: resolved.model.id,
						thinkingLevel: resolved.thinkingLevel,
						contextBudget,
						...(routeReason ? { routeReason } : {}),
						...(resolved.handoff ? { handoff: resolved.handoff } : {}),
						...(audit?.source ? { source: audit.source } : {}),
						...(audit?.intent ? { intent: audit.intent } : {}),
						...(audit?.complexity ? { complexity: audit.complexity } : {}),
						...(audit?.confidence !== undefined ? { confidence: audit.confidence } : {}),
						...(audit?.probabilities ? { probabilities: audit.probabilities } : {}),
						...(audit?.stepDecision ? { stepDecision: audit.stepDecision } : {}),
						...(audit?.classifierModel ? { classifierModel: audit.classifierModel } : {}),
						...(audit?.latencyMs !== undefined ? { latencyMs: audit.latencyMs } : {}),
						...(audit?.fallbackReason ? { fallbackReason: audit.fallbackReason } : {}),
					});
				} catch {}
				if (request.reason === "user" || request.reason === "retry" || (request.reason === "continuation" && routeReason)) {
					const turns = recentUserTurns(request.messages);
					writeAuditLog({
						ts: new Date().toISOString(),
						autoMode: mode,
						reason: request.reason,
						model: modelKey(resolved.model),
						thinkingLevel: resolved.thinkingLevel,
						estTokens,
						hasImages: turns.hasImages,
						recentToolErrors: turns.recentToolErrors,
						...(routeReason ? { routeReason } : {}),
						...(resolved.handoff ? { handoff: resolved.handoff } : {}),
						...(audit ?? {}),
						...(audit?.fallbackReason ? { fallbackReason: audit.fallbackReason.split(":", 1)[0] } : {}),
					});
				}
			};
			if (request.purpose !== "summary" && request.reason !== "direct") {
				if (request.onCommit) request.onCommit(publish);
				else publish();
			}
			return resolved;
		},
	};
	pi.registerVirtualModel<RouterState>(virtualDef);
}
