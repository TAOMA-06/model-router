import { type AssistantMessage, type Message } from "@earendil-works/pi-ai";
import { type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type ModelSpec, type Intent, type Complexity, type Lane, type Phase, type RouterStateObject, type RouterState, type RouteRequest, type UserTurn, type RecentMessageSummary, type RecentTurns } from "./contracts.ts";
import { ASTRA, SOL, TERRA, LUNA } from "./catalog.ts";
import { isAllowedModel, getSubscriptionModel } from "./transport.ts";
import { EDIT_TOOLS, MAX_ASSISTANT_EXCERPT_CHARS, MAX_RECENT_MESSAGES, MAX_RECENT_MSG_CHARS, GROK_REQUEST_RE } from "./policy.ts";
import { parseUserTurn } from "./skills.ts";

export function extractText(content: Message["content"]): string {
	if (typeof content === "string") return content;
	return content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
}

export function hasImageBlocks(content: Message["content"]): boolean {
	if (typeof content === "string") return false;
	return content.some((block) => block.type === "image");
}
export function isSuccessfulAssistant(message: Message): message is AssistantMessage {
	return message.role === "assistant" && message.stopReason !== "error" && message.stopReason !== "aborted";
}

export function requestsGrok(turn: UserTurn): boolean {
	return GROK_REQUEST_RE.test(turn.text.trim());
}

export function summarizeMessage(message: Message): RecentMessageSummary | undefined {
	if (message.role === "user") {
		const hasImages = hasImageBlocks(message.content);
		const parsed = parseUserTurn(extractText(message.content), hasImages);
		const text = parsed.text.trim().slice(0, MAX_RECENT_MSG_CHARS);
		return {
			role: "user",
			...(text ? { text } : {}),
			...(hasImages ? { has_image: true } : {}),
		};
	}
	if (isSuccessfulAssistant(message)) {
		const text = extractText(message.content).trim().slice(-MAX_RECENT_MSG_CHARS);
		const tools = message.content.flatMap((block) => (block.type === "toolCall" ? [block.name] : []));
		return {
			role: "assistant",
			...(text ? { text } : {}),
			...(tools.length ? { tools: [...new Set(tools)].slice(0, 6) } : {}),
		};
	}
	if (message.role === "toolResult") {
		const toolName = (message as { toolName?: string }).toolName;
		const isError = (message as { isError?: boolean }).isError === true;
		return {
			role: "toolResult",
			...(toolName ? { tool_name: toolName } : {}),
			...(isError ? { is_error: true } : {}),
		};
	}
	return undefined;
}

export function recentUserTurns(messages: readonly Message[]): RecentTurns {
	const currentIndex = messages.findLastIndex((message) => message.role === "user");
	const currentMsg = currentIndex >= 0 ? messages[currentIndex] : undefined;
	const currentHasImages = currentMsg ? hasImageBlocks(currentMsg.content) : false;
	const current = parseUserTurn(currentMsg ? extractText(currentMsg.content) : "", currentHasImages);

	// `lastUserText` comes from the most recent user message containing non-empty text.
	let lastUserText: string | undefined = current.text.trim() || undefined;
	if (!lastUserText) {
		for (let i = currentIndex - 1; i >= 0; i--) {
			const msg = messages[i];
			if (msg.role !== "user") continue;
			const parsed = parseUserTurn(extractText(msg.content), hasImageBlocks(msg.content));
			if (parsed.text.trim()) {
				lastUserText = parsed.text.trim();
				break;
			}
		}
	}

	let previous: UserTurn | undefined;
	let previousIndex: number | undefined;
	let assistantExcerpt: string | undefined;
	for (let i = currentIndex - 1; i >= 0; i--) {
		const message = messages[i];
		if (message.role === "user") {
			previous = parseUserTurn(extractText(message.content), hasImageBlocks(message.content));
			previousIndex = i;
			break;
		}
		if (!assistantExcerpt && isSuccessfulAssistant(message)) {
			assistantExcerpt = extractText(message.content).trim().slice(-MAX_ASSISTANT_EXCERPT_CHARS);
		}
	}

	// Collect bounded summary of up to 6 most recent non-system messages (excluding the current user prompt itself
	// to avoid duplicating `prompt`), plus lightweight tool error / edit / image signals.
	const recentMessages: RecentMessageSummary[] = [];
	let hasImages = currentHasImages;
	let recentToolErrors = 0;
	let editedFilesRecently = false;
	const scanStart = Math.max(0, messages.length - 12);
	for (let i = messages.length - 1; i >= scanStart; i--) {
		const message = messages[i];
		if (message.role === "user" && hasImageBlocks(message.content)) hasImages = true;
		if (message.role === "toolResult") {
			const tr = message as { toolName?: string; isError?: boolean };
			if (tr.isError) recentToolErrors++;
			else if (tr.toolName && EDIT_TOOLS.has(tr.toolName)) editedFilesRecently = true;
		}
		if (i === currentIndex) continue;
		if (recentMessages.length < MAX_RECENT_MESSAGES) {
			const summary = summarizeMessage(message);
			if (summary) recentMessages.push(summary);
		}
	}
	recentMessages.reverse();

	return {
		current,
		lastUserText,
		previous,
		previousIndex,
		assistantExcerpt,
		recentMessages,
		hasImages,
		recentToolErrors,
		editedFilesRecently,
	};
}

export function previousBeforeOverrides(messages: readonly Message[], beforeIndex: number, ctx: ExtensionContext): RouteRequest["previous"] {
	let answer: AssistantMessage | undefined;
	for (let i = beforeIndex - 1; i >= 0; i--) {
		const message = messages[i];
		if (isSuccessfulAssistant(message)) answer ??= message;
		if (message.role !== "user") continue;
		if (answer && !requestsGrok(parseUserTurn(extractText(message.content)))) {
			const spec = { provider: answer.provider, id: answer.model };
			const model = isAllowedModel(spec) ? getSubscriptionModel(ctx, spec.id) : undefined;
			if (model) return { model, thinkingLevel: answer.thinkingLevel };
		}
		answer = undefined;
	}
	return undefined;
}

export function laneFromModel(model: ModelSpec | undefined): Lane | null {
	if (!isAllowedModel(model)) return null;
	return ({ [LUNA]: "quick_qa", [SOL]: "code", [ASTRA]: "review_debug", [TERRA]: "explore" } as const)[model.id];
}

export function isLane(value: unknown): value is Lane {
	return (
		value === "quick_qa" ||
		value === "code" ||
		value === "plan" ||
		value === "review_debug" ||
		value === "explore" ||
		value === "deliberate"
	);
}

export function isIntent(value: unknown): value is Intent {
	return value === "continue" || isLane(value);
}

export function isComplexity(value: unknown): value is Complexity {
	return value === "low" || value === "medium" || value === "high";
}
export function readRouterState(raw: RouterState | undefined): RouterStateObject {
	if (raw === "deliberate" || raw === "standard") return { phase: raw };
	if (raw && typeof raw === "object" && (raw.phase === "deliberate" || raw.phase === "standard")) {
		return raw.lastIntent && isLane(raw.lastIntent)
			? { phase: raw.phase, lastIntent: raw.lastIntent }
			: { phase: raw.phase };
	}
	return { phase: "standard" };
}

export function nextRouterState(
	raw: RouterState | undefined,
	phase: Phase,
	lastIntent?: Lane,
): RouterState | undefined {
	if (raw && typeof raw === "object" && raw.phase === phase && raw.lastIntent === lastIntent) {
		return raw;
	}
	if (raw === undefined && phase === "standard" && !lastIntent) {
		return undefined;
	}
	return lastIntent ? { phase, lastIntent } : { phase };
}
