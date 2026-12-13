import { type Demand } from "./contracts.ts";

export const SUBSCRIPTION_PROVIDER = "openai";
export const ASTRA = "gpt-6.3-astra";
export const SOL = "gpt-6.2-sol";
export const TERRA = "gpt-6.1-terra";
export const LUNA = "gpt-6-luna";
export const ALL_ALLOWED_IDS = [ASTRA, SOL, TERRA, LUNA] as const;
export const MODEL_LABELS = { [ASTRA]: "Astra", [SOL]: "Sol", [TERRA]: "Terra", [LUNA]: "Luna" } as const;
export type AllowedId = keyof typeof MODEL_LABELS;
export const CANDIDATES = {
	[ASTRA]: [ASTRA, SOL, TERRA, LUNA],
	[SOL]: [SOL, ASTRA, TERRA, LUNA],
	[TERRA]: [TERRA, ASTRA, SOL, LUNA],
	[LUNA]: [LUNA, TERRA, SOL, ASTRA],
} as const satisfies Record<AllowedId, readonly AllowedId[]>;
export const DELIBERATE_CHAIN = CANDIDATES[ASTRA];

// Conservative ordinal policy, not benchmark scores or fabricated token prices.
// Only compare candidates already admitted by the host subscription gate.
export const CAPABILITIES: Record<AllowedId, Pick<Demand, "reasoning" | "coding" | "debugging" | "tools">> = {
	[LUNA]:  { reasoning: 1, coding: 0, debugging: 0, tools: 1 },
	[TERRA]: { reasoning: 1, coding: 1, debugging: 1, tools: 1 },
	[SOL]:   { reasoning: 1, coding: 1, debugging: 1, tools: 1 },
	[ASTRA]: { reasoning: 2, coding: 2, debugging: 2, tools: 2 },
};
