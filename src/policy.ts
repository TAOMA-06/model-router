import { type ModelThinkingLevel } from "@earendil-works/pi-ai";
import { type Intent, type RouterEffort } from "./contracts.ts";

export const DELIBERATE_SKILLS = new Set([
	"brainstorming", "design-an-interface", "grill-me", "grill-with-docs", "grilling", "to-spec", "retro",
	"wayfinder", "eng-architecture-rfc", "writing-fragments", "writing-shape", "to-questionnaire",
]);
export const PLANNING_SKILLS = new Set(["to-tickets", "writing-plans"]);
export const WORK_SKILLS = new Set(["implement", "tdd", "code-review", "diagnosing-bugs", "systematic-debugging", "research"]);
export const EDIT_TOOLS = new Set(["edit", "write"]);
export const ROUTE_REASONS: Record<Intent, string> = {
	continue: "延续当前任务",
	quick_qa: "快问或整理",
	code: "代码实现",
	plan: "流程规划",
	review_debug: "审查或排障",
	explore: "发散或复核",
	deliberate: "提炼与决策",
};
export const CACHE_STICKY_THRESHOLD = 25_000;
export const LARGE_CACHE_STICKY_THRESHOLD = 80_000;

// Classifier response format and local routing thresholds.
export const CLASSIFIER_PROVIDER = "lmstudio";
export const FALLBACK_CLASSIFIER_ID = "h2o-lightning-4b";
export const CLASSIFY_TIMEOUT_MS = 2_000;
export const MAX_PROMPT_CHARS = 4_000;
export const MAX_PREV_PROMPT_CHARS = 600;
export const MAX_ASSISTANT_EXCERPT_CHARS = 800;
export const MAX_RECENT_MESSAGES = 6;
export const MAX_RECENT_MSG_CHARS = 400;
export const MAX_SKILL_PURPOSE_CHARS = 400;

export const DELIBERATE_PROB_THRESHOLD = 0.55;
// Prefer an extra reasoning pass when the classifier is on the boundary.
export const HIGH_COMPLEXITY_SCORE = 1.35;
export const HIGH_COMPLEXITY_CONFIDENCE = 0.50;
export const MAX_EFFORT_SCORE = 1.85;
export const MAX_EFFORT_CONFIDENCE = 0.70;
export const LOW_COMPLEXITY_CONFIDENCE = 0.55;
export const WARM_SWITCH_CONFIDENCE = 0.60;
export const LARGE_CACHE_SWITCH_CONFIDENCE = 0.70;

export const ROUTER_DEFAULT_EFFORT: RouterEffort = "medium";
export function strongestEffort(...levels: (ModelThinkingLevel | undefined)[]): RouterEffort {
	return levels.includes("max")
		? "max"
		: levels.includes("xhigh")
			? "xhigh"
			: levels.includes("high")
				? "high"
				: ROUTER_DEFAULT_EFFORT;
}

export const CONTINUE_RE = /^(?:(?:继续|好的?|可以|行|按你说的)(?=[，,。！？!?.\s]|$)|(?:go ahead|continue|ok|yes|proceed)\b)/i;
export const GROK_REQUEST_RE = /^(?:(?:这(?:一)?轮|这次|本轮|(?:for )?this turn)[，,\s]*)?(?:请(?:你)?\s*(?:(?:用|让)\s*)?|(?:用|让)\s*|(?:please\s+)?(?:use|ask)\s+)Grok(?:[- ]?4\.7)?(?![\w.\-]|\s*(?:的|和|与|或|还是|\band\b|\bor\b|\bvs\b))/i;
export const SKILL_NAV_RE = /(?:哪[个些种]|什么|推荐.{0,8})\s*(?:skills?|技能|流程|工作流)|(?:which|what|recommend).{0,28}\b(?:skills?|workflow)\b/i;
export const ADDITIONAL_DELIVERABLE_RE = /(?:并请|并且|同时|另外|顺带).{0,24}(?:帮我|给|说明|写|列|分析|判断|输出)|\b(?:also|in addition)\b/i;
export const DECISION_OUTPUT_RE =
	/(?:帮我|请你?|需要你)\s*(?:权衡|做取舍|拍板)|选错.{0,12}(?:代价|后果|风险)|(?:保留|列出|呈现|梳理).{0,14}(?:分歧|冲突)|(?:说明|解释).{0,18}(?:为什么选|为何选|选择理由|取舍)|比较.{0,20}(?:后果|代价|风险)|找(?:出|到)?主线|决定(?:要|该)?(?:舍弃|砍掉|保留)|(?:你会|你建议).{0,12}(?:砍|删|舍弃|保留|优先|推迟|选).{0,12}(?:哪个|哪项|哪些)|preserv(?:e|ing).{0,20}(?:disagreement|dissent)|explain.{0,24}(?:why we (?:chose|picked)|the rationale)|compare.{0,24}(?:consequences|trade[- ]?offs?)/i;
export const DELIBERATE_RE =
	/权衡|取舍|拍板|先.{1,30}还是先|(?:相互|互相)冲突|(?:提炼|识别|找出).{0,24}(?:关键约束|隐藏假设|潜在矛盾)|(?:依赖关系|(?:发布|上线|部署)顺序).{0,12}(?:(?:仍有|尚有|存在)(?:重大)?(?:分歧|争议)|未定|未决)|头脑风暴|脑暴|发散.{0,8}(?:方案|思路|路线)|trade[- ]?offs?|brainstorm|weigh.{0,20}(?:risks|options)|(?:conflicting|incompatible) requirements/i;
export const JUDGMENT_PURPOSE_RE = /编辑判断|访谈提纲|(?:识别|澄清|追问).{0,14}(?:分歧|未决|假设)|editorial judg(?:e)?ment|coherent argument|shape raw material|decision.{0,48}questionnaire|(?:probing|design) interview|(?:surface|resolve).{0,28}(?:disagreements|conflicts)/i;
export const COMPRESSION_ONLY_RE = /^(?:请\s*)?(?:(?:把|将)[^，。；：！？\n]{1,40}?(?:压到|压成|压缩到|缩到|浓缩成|总结成)\s*(?:不超过|约|最多)?\s*\d+\s*(?:个)?(?:字|词|字符)(?:以内|左右)?|(?:summar[iz]e|condense)\s+[^,;:!?\n]{1,100}?\s+(?:to|in|into)\s+(?:at most\s+)?\d+\s+(?:words|characters))[。！!.\s]*$/i;
export const FORMAT_ONLY_RE = /^(?:请\s*)?只(?:(?:改|调整)(?:一下)?(?:格式|排版)|排版|把[^，。；\n]{1,30}(?:改|转)成\s*(?:Markdown|CSV|JSON|表格|列表)(?:\s*(?:表格|列表))?)(?:[，,]\s*(?:不要改内容|不改内容|内容不变))?[。！!.\s]*$/i;
export const NOTES_ONLY_RE = /^(?:(?:请\s*|帮我\s*)?(?:只\s*)?(?:整理|总结|归纳)(?:一下)?(?:上述|上面的|这(?:些|份|轮|段)|本(?:次|轮))?(?:笔记|记录|材料|内容|对话|访谈|会议纪要)|(?:please\s+)?(?:just\s+)?(?:summari[sz]e|organize)\s+(?:this|these|the)\s+(?:notes|transcript|conversation|meeting minutes))[。！!.\s]*$/i;
export const EXECUTE_NOW_RE = /^(?:(?:按(?:照)?|(?:我)?选)[^\n。！？]{1,36}?)?(?:请|现在|直接)?(?:开始(?:实施|实现|执行|落地|写代码|改代码)|动手改代码)(?=吧|[，,。！!.\s]|$)|^(?:(?:go with|pick) .{1,36} and )?(?:start (?:implementing|coding)|implement it)(?=[.!\s]|$)/i;
export const AGREED_EXECUTION_RE = /^(?:那就|就|直接)?按(?:照)?\s*(?:第[一二两三四五六七八九十\d]+[个条种]?(?:方案)?|方案\s*[A-D]|这个方案|原方案)\s*(?:来|做|改|执行|实施|落地)(?=吧?(?:[，,。！？!?!.\s]|$))/i;
export const DECIDED_EXECUTION_RE = /^(?:就定\s*(?:方案\s*)?[A-D]|方案(?:定了|已(?:经)?定了?)|讨论结束)\s*[，,。；;：:！!\n]\s*(?:现在|立即|马上)\s*(?:动手(?:改代码)?|写代码|开始(?:实施|写代码))(?=吧?(?:[，,。；;：:！!.\s]|$))/i;
export const DEFER_IMPLEMENTATION_RE = /(?:先(?:不|别)|暂(?:时)?不|不要|不用|不必|别)\s*(?:先|马上|立即|直接)?\s*(?:开始|着手)?\s*(?:改|写(?:代码|测试|脚本|(?=[，,。；;、：:！？!?\s]|$))|接入|实现|实施|执行|落地|开工|动手)|\b(?:do not|don't|hold off (?:on)?)\s+(?:implement|code|write|edit|start|change|build)/i;
export const DIRECT_CODE_REQUEST_RE = /^(?:(?:请(?:你)?|帮我|现在|直接)\s*)?(?:改代码|写(?:一[个段]|个)?(?:代码|测试|函数|脚本)|修复|新增|删除|创建|实现(?:这个|该)(?:方案|功能)|把(?:上面|前面|这些).{0,24}(?:修掉|改掉|修复)|都(?:修掉|改掉)|(?:implement|fix|refactor|write|update|add)\s+\S)/i;
export const ASK_MORE_RE = /(?:继续|接着)(?:追问|提问)|再问我|\bkeep asking\b/i;
export const DELIBERATE_FOLLOWUP_RE = /^(?:(?:继续(?:追问|提问|聊|讨论)?|接着(?:问|聊)|下一问|好(?:的)?|可以)(?:[。！!.\s]*$)|(?:我)?(?:就|还是)?选(?:第?[一二两三四五六七八九十\d]+[个条种]?|[A-D]\b)(?=方案|[，,。！!.\s]|$)|(?:约束|预算|工期|时间|期限|人手)(?:是|只有|最多|不超过|[：:])|(?:keep asking|go with option|option [\da-d])\b)/i;
export const REFERENTIAL_REPLY_RE = /^(?:前者|后者|第[一二两三四五六七八九十\d]+[个条种]|(?:那就|就)?按(?:照)?第|那?还有(?:没有|别的|其他)|(?:这个|那个|上述)方案|(?:the former|the latter)\b)/i;
export const ASKED_OPTION_RE = /[?？]|(?:选项|方案)\s*[A-D1-9]|你更(?:关心|在意|担心|倾向)/i;
export const ANSWER_TO_QUESTION_RE = /^(?:我更(?:在意|看重|担心|倾向)|那(?:还能|要是|如果|剩下的|会不会)|这个取舍)/i;
export const REVIEW_RE =
	/(code ?review|\breview\b|审查|评审|终审|检查.{0,8}(diff|代码|改动|变更)|看下.{0,8}diff|diff ?审查|合并前|pull request|\bCR\b|\bPR\b|排查|根因|死锁|竞态|root cause|diagnose|debug)/i;
export const HIGH_STAKES_RE =
	/(死锁|竞态|并发|安全漏洞|支付|终审|顽固|反复|连续.*没解决|deadlock|race condition|security|critical|unresolved)/i;
export const MAX_EFFORT_TASK_RE =
	/(?:偶发|反复|难以复现|intermittent|hard.to.reproduce).{0,32}(?:并发|死锁|竞态|deadlock|race condition)|(?:死锁|竞态|deadlock|race condition).{0,48}(?:偶发|反复|未解决|unresolved|intermittent)|(?:多次|反复).{0,24}(?:失败|没解决|未解决)|repeated.{0,20}(?:unresolved failures|failures? despite)|(?:关键|高风险|生产).{0,24}(?:安全终审|安全审计|数据迁移)|(?:critical|production).{0,24}(?:security audit|data migration)/i;
export const EXEC_PLAN_RE =
	/(施工计划|实施计划|改造计划|落地(方案|步骤)|改动步骤|分步|拆成.*步骤|排期|清单|checklist|step-by-step|rollout plan|implementation plan|plan\.md)/i;
export const PLAN_RE =
	/(架构|设计|方案|规划|选型|权衡|\bRFC\b|overall architecture|architecture|design|plan(ning)?|trade-?off)/i;
export const EXPLORE_RE =
	/(头脑风暴|脑暴|创意|灵感|发散|第二意见|换个.*视角|反常规|brainstorm|second opinion|alternative perspective|ideation)/i;
export const CODE_RE =
	/(写(一|个|段|点|代码|函数|测试|脚本)|实现|新增|删除|创建|迁移|替换|重构|改代码|改一下|修 ?bug|修复|报错|加(一个|个|上|入|参数|功能|支持|字段|接口)|改成|改为|合并.{0,8}(?:pr|分支|main|master)|提\s*pr|跑(?:一下)?测试|执行测试|推送分支|implement|add [a-z]|fix |change |update |create |write |refactor|merge\b|rebase\b|cherry-pick\b)/i;
export const QUESTION_RE = /([?？]\s*$|什么|怎么|如何|哪个|哪些|为什么|为何|是不是|能不能|等于|多少|区别)/;
export const SMALL_EDIT_RE = /(typo|拼写|加一个参数|改一下.*脚本|顺便改|小改|rename|one-?line)/i;

// Budget tracks the working set, not the length of its current projection or the model's reasoning level.
export const NEW_TASK_RE = /^(?:新(?:的)?任务|换个(?:任务|话题)|另一个问题|(?:new task|unrelated question|switch topics)\b)\s*[:：,，—-]?\s*/i;
export const BUDGET_CONTINUE_RE = /^(?:(?:好的?|行|可以|ok(?:ay)?|yes)[，,、.!。！\s]+)?(?:请\s*|please\s+)?(?:(?:继续|接着)(?:做|问|追问|提问|聊|讨论|排查|调试|执行|实施|实现|修复)?|continue|keep going|go on|go ahead|proceed|resume)(?:吧?[。.!！?？\s]*$|\s+(?:with|from)\b|[，,：:]|(?:上面|前面|刚才|之前|这项|这轮|这个))/i;
export const LIGHT_TASK_RE = /^(?:请\s*|帮我\s*|please\s+)?(?:只(?:需|要)?(?:总结|翻译|整理|调整?格式|改.{0,8}拼写)|(?:简单|简短|快速)(?:总结|回答|解释)|(?:summari[sz]e|translate|reformat)\b)/i;
export const SCOPED_WORK_RE = /(?:(?:跨|多个?)(?:文件|模块|组件)|联调|端到端|回归测试|全量回归|迁移|重构|(?:multi|cross)[- ](?:file|module|component)|end[- ]to[- ]end|regression (?:suite|tests?)|migration|refactor)/i;
export const DEEP_RESEARCH_TASK_RE = /^(?:(?:请你?|帮我)\s*)?(?:(?:对.{1,40}进行|做(?:一次|一个)?|进行)\s*)?(?:深度|深入)(?:研究|调研)|^(?:please\s+)?(?:(?:do|run|conduct|perform)\s+(?:an?\s+)?)?(?:deep research|in-depth (?:study|research|investigation))\b/i;
export const BROAD_SCOPE_RE = /(?:跨(?:多个?)?(?:仓(?:库)?|系统|服务|子系统|会话)|全(?:仓|链路|系统|历史)|多(?:个)?(?:仓库|系统|服务|子系统|会话)|\bcross[- ](?:repo(?:sitor(?:y|ies)|s)?|services?|systems?|sessions?)\b|(?:several|multiple|all) (?:repositor(?:y|ies)|repos|services|subsystems|sessions)|entire (?:repository|codebase|history))/i;
export const RETAIN_EVIDENCE_RE = /(?:保留|对照|串联|关联|追溯|逐条核对|逐条比对|引用)[^。！？\n]{0,40}(?:原文|日志|证据|堆栈|回执|输出|历史记录|快照|trace|diff)|(?:retain|preserve|correlate|reconcile|cross[- ]reference|trace|cite|compare)[^.!?\n]{0,64}(?:evidence|logs?|traces?|tool (?:results?|outputs?)|test outputs?|transcripts?|snapshots?|diffs?)/i;
export const DECLINE_EVIDENCE_RE = /(?:不用|无需|不必|不要|不需要|不)\s*(?:保留|对照|串联|关联|追溯|逐条核对|逐条比对|引用)|\b(?:no need to|do not|don't|without)\s+(?:retain|preserv|correlat|reconcil|cross[- ]referenc|trac|cit|compar)\w*\b/i;
export const FULL_EVIDENCE_RE = /(?:全(?:部|量|套|程)|完整|未经删减|逐条|原样)[^。！？\n]{0,16}(?:日志|证据|堆栈|回执|轨迹|历史|工具输出)|(?:all|complete|full|unabridged|raw) (?:the )?(?:logs?|traces?|evidence|transcripts?|tool (?:results?|outputs?))/i;
