import { type Message, type ModelThinkingLevel } from "@earendil-works/pi-ai";
import { calculateContextTokens, estimateTokens, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type ModelSpec, type SubscriptionModel, type Route } from "./contracts.ts";
import { SUBSCRIPTION_PROVIDER, ALL_ALLOWED_IDS, MODEL_LABELS, type AllowedId, CANDIDATES } from "./catalog.ts";

export function modelKey(spec: ModelSpec): string {
	return `${spec.provider}/${spec.id}`;
}

export function isAllowedModel(model: ModelSpec | undefined): model is { provider: typeof SUBSCRIPTION_PROVIDER; id: AllowedId } {
	return model?.provider === SUBSCRIPTION_PROVIDER && Object.hasOwn(MODEL_LABELS, model.id);
}

export function getSubscriptionModel(ctx: ExtensionContext, id: AllowedId): SubscriptionModel | undefined {
	const registry = ctx.modelRegistry;
	const model = registry.find(SUBSCRIPTION_PROVIDER, id);
	// Pi's unified OpenAI provider serves both billing modes on openai-responses.
	// Require the public effective OAuth check AND the provider's subscription capability.
	if (!isAllowedModel(model) || model.id !== id || model.api !== "openai-responses" ||
		model.baseUrl !== "https://api.openai.com/v1" ||
		Object.keys(model.headers ?? {}).some((name) => name.toLowerCase() === "authorization") ||
		!registry.hasConfiguredAuth(model) ||
		!registry.isUsingOAuth?.(model) || registry.getProvider?.(SUBSCRIPTION_PROVIDER)?.auth.oauth?.isSubscription !== true ||
		registry.getProviderAuthStatus?.(SUBSCRIPTION_PROVIDER)?.source === "runtime") return undefined;
	return model;
}
export function estimateContextTokens(messages: readonly Message[]): number {
	let trailingTokens = 0;
	for (let i = messages.length - 1; i >= 0; i--) {
		const msg = messages[i];
		if (msg.role === "assistant") {
			if (msg.stopReason === "error" || msg.stopReason === "aborted") continue;
			const observed = calculateContextTokens(msg.usage);
			if (Number.isFinite(observed) && observed > 0) return observed + trailingTokens;
		}
		trailingTokens += estimateTokens(msg);
	}
	return trailingTokens;
}

export type SizingContext = ExtensionContext & { sizingOnly?: true };

export function fitsContext(ctx: SizingContext, model: Route["model"], estTokens: number, continuing = false): boolean {
	// Cold preview chooses a physical window to compact against. Applying its soft budget
	// here would skip that model precisely when it needs compaction.
	if (ctx.sizingOnly) return model.contextWindow <= 0 || estTokens <= model.contextWindow;
	const getCompaction = (ctx as { getCompactionSettings?: (m: Route["model"]) => { reserveTokens: number } }).getCompactionSettings;
	const reserveTokens = typeof getCompaction === "function" ? getCompaction(model).reserveTokens : 32_768;
	const headroom = continuing ? Math.max(32_000, model.maxTokens, reserveTokens) : reserveTokens;
	return model.contextWindow <= 0 || estTokens <= model.contextWindow - headroom;
}
export function availableSubscriptionModels(ctx: ExtensionContext, ids: readonly AllowedId[] = ALL_ALLOWED_IDS): SubscriptionModel[] {
	return ids.flatMap((id) => getSubscriptionModel(ctx, id) ?? []);
}

export function supportsImages(model: SubscriptionModel): boolean {
	return !Array.isArray(model.input) || model.input.includes("image");
}

export function pick(
	ctx: ExtensionContext,
	primary: AllowedId,
	estTokens: number,
	thinkingLevel: ModelThinkingLevel,
	options: {
		candidates?: readonly AllowedId[];
		continuing?: boolean;
		afterOverflow?: boolean;
		from?: AllowedId;
		cause?: string;
		requireImages?: boolean;
	} = {},
): Route {
	const models = availableSubscriptionModels(ctx, options.candidates ?? CANDIDATES[primary]);
	if (!models.length) {
		throw new Error(`router/auto: No available OpenAI ChatGPT subscription model (${Object.keys(MODEL_LABELS).join(", ")}). Use /login → Sign in with ChatGPT for openai; API keys are not accepted.`);
	}
	const incumbent = models.find((model) => model.id === (options.from ?? primary));
	const imageAware = options.requireImages ? models.filter(supportsImages) : models;
	const pool = imageAware.length ? imageAware : models;
	// An actual upstream overflow can invalidate the estimate. Try a strictly larger
	// window first; equal (or smaller) windows fall back to Pi's native compaction.
	const fitting = pool.find((model) =>
		(!options.afterOverflow || !incumbent || model.contextWindow > incumbent.contextWindow) &&
		fitsContext(ctx, model, estTokens, options.continuing));
	// Only a largest configured window can be handed to Pi for compaction. In a tie
	// preserve the incumbent/primary rather than churning a warm prompt cache.
	const largest = pool.reduce((best, model) => model.contextWindow > best.contextWindow ? model : best, incumbent && pool.includes(incumbent) ? incumbent : pool[0]);
	const model = fitting ?? largest;
	const from = options.from ?? primary;
	const cause = options.cause ?? (incumbent ? "上下文上限" : "不可用");
	return { model, thinkingLevel, ...(model.id !== from ? { handoff: `${MODEL_LABELS[from]}→${MODEL_LABELS[model.id]}（${cause}）` } : {}) };
}
