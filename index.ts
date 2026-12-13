import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { FusionOptions } from "./src/contracts.ts";
import { installFusion } from "./src/pi.ts";
export type { FusionOptions, FusionPlugin, Decision, Demand, Features, Workflow, AgentRole } from "./src/contracts.ts";

/** Explicit composition only. Never load executable plugins from an untrusted project. */
export function createFusion(options: FusionOptions = {}) {
	const plugins = [...(options.plugins ?? [])];
	if (new Set(plugins.map(p => p.name)).size !== plugins.length) throw new Error("Duplicate Fusion plugin name");
	return (pi: ExtensionAPI) => installFusion(pi, { ...options, plugins });
}
export default createFusion();
