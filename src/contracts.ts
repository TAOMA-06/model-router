import { type ModelThinkingLevel } from "@earendil-works/pi-ai";
import { type ModelRoute, type ModelRouteRequest } from "@earendil-works/pi-coding-agent";
import { SUBSCRIPTION_PROVIDER, type AllowedId } from "./catalog.ts";

export interface ModelSpec {
	provider: string;
	id: string;
}

export type Intent = "continue" | "quick_qa" | "code" | "plan" | "review_debug" | "explore" | "deliberate";
export type Complexity = "low" | "medium" | "high";
export type RouterEffort = Extract<ModelThinkingLevel, "low" | "medium" | "high" | "xhigh" | "max">;
export type Lane = Exclude<Intent, "continue">;
export type Phase = "deliberate" | "standard";
export interface RouterStateObject {
	skill?: string;
	phase: Phase;
	lastIntent?: Lane;
}
export type RouterState = Phase | RouterStateObject;
export type RouteSource =
	| "direct"
	| "retry"
	| "continuation"
	| "astraplan"
	| "grok_redirect"
	| "explicit"
	| "image_only"
	| "single_candidate"
	| "classifier"
	| "heuristic"
	| "sticky";

export type AstraPlanPhase = "off" | "plan" | "execute";
export type AstraPlanExecTarget = "astra" | "sol";
export interface AstraPlanRuntimeState {
	phase: AstraPlanPhase;
	execTarget: AstraPlanExecTarget;
}
export const AUTO_MODES = ["fast", "balance", "performance"] as const;
export type AutoMode = typeof AUTO_MODES[number];
export const MODE_ENTRY = "virtual-router:mode";
export type RouteRequest = ModelRouteRequest<RouterState> & {
	autoMode?: AutoMode;
	plugins?: readonly FusionPlugin[];
	role?: AgentRole;
	revision?: boolean;
	reviewsEnabled?: boolean;
	failures?: Map<AllowedId, number>;
	observedSkill?: string;
	contextTokens?: number;
	purpose?: string;
	consecutiveFailures?: number;
	onCommit?: (publish: () => void) => void;
};
export type SubscriptionModel = ModelRoute<RouterState>["model"] & { provider: typeof SUBSCRIPTION_PROVIDER; id: AllowedId };

export interface RouteAuditMeta {
	skill?: string;
	decision?: Decision;
	stepDecision?: "routine" | "investigate" | "blocked";
	source: RouteSource;
	intent?: Intent;
	complexity?: Complexity;
	confidence?: number;
	probabilities?: Record<string, number>;
	classifierModel?: string;
	latencyMs?: number;
	fallbackReason?: string;
}

export type Route = Omit<ModelRoute<RouterState>, "model"> & {
	model: SubscriptionModel;
	handoff?: string;
	routeReason?: string;
	contextBudget?: ContextBudget;
	audit?: RouteAuditMeta;
};

export const TASK_BUDGETS = { light: 180_000, work: 260_000, evidence: 1_050_000 } as const;
export type ContextBudget = typeof TASK_BUDGETS[keyof typeof TASK_BUDGETS];

export interface Classification {
	demand?: Partial<Demand>;
	intent: Intent;
	complexity: Complexity;
	maxEffort?: true;
	source: "explicit" | "classifier" | "heuristic";
	confidence?: number;
	probabilities?: Record<string, number>;
	classifierModel?: string;
	latencyMs?: number;
	fallbackReason?: string;
}

export interface UserTurn {
	text: string;
	skill?: string;
	hasImages?: boolean;
}

export interface RecentMessageSummary {
	role: "user" | "assistant" | "toolResult";
	text?: string;
	has_image?: boolean;
	tools?: string[];
	tool_name?: string;
	is_error?: boolean;
}

export interface RequestStats {
	message_count: number;
	estimated_input_tokens: number;
	has_images: boolean;
	has_tools: boolean;
	reasoning_requested: boolean;
	recent_tool_errors: number;
	edited_files_recently: boolean;
}

export interface RecentTurns {
	current: UserTurn;
	lastUserText?: string;
	previous?: UserTurn;
	previousIndex?: number;
	assistantExcerpt?: string;
	recentMessages: RecentMessageSummary[];
	hasImages: boolean;
	recentToolErrors: number;
	editedFilesRecently: boolean;
}

export const AXES = ["reasoning", "coding", "debugging", "tools", "risk", "uncertainty"] as const;
export type Grade = 0 | 1 | 2;
export type Demand = Record<typeof AXES[number], Grade>;
export type Workflow = "single" | "cascade" | "critique";
export type AgentRole = "main" | "scout" | "worker" | "reviewer" | "planner";
export interface Features {
	mode: AutoMode;
	role: AgentRole;
	intent: Intent;
	complexity: Complexity;
	skill?: string;
	images: boolean;
	warm: boolean;
}
export interface Decision extends Features { demand: Demand; workflow: Workflow; }
export interface FusionPlugin {
	readonly name: string;
	readonly skills?: Readonly<Record<string, Lane>>;
	/** Pure, synchronous. Only increases requirements. No transcript or Pi handle. */
	demand?(features: Readonly<Features>): Partial<Demand>;
	allowReview?(event: Readonly<Decision>): boolean;
	onDecision?(event: Readonly<Decision>): void;
}
export interface FusionOptions {
	plugins?: readonly FusionPlugin[];
	role?: AgentRole;
	reviews?: boolean;
}
