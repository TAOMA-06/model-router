# Model Router for Pi

在 Pi 中选择 `router/auto`，通过 `/fast`、`/balance` 或 `/performance` 调整选模偏好。插件会结合任务、技能阶段和工具结果选择模型与推理强度，不需要修改 Pi 内核。

*An unofficial Pi extension for skill-aware model routing, adaptive reasoning, and opt-in independent reviews. It uses an existing ChatGPT subscription through Pi. No API-key fallback.*

## 快速开始 · Quick start

需要 Node.js 22.22+ 和支持 `registerVirtualModel` 的 Pi。已在 Pi 1.10.0 上验证。需要通过 Pi 的 `/login` 登录 OpenAI ChatGPT 订阅，并能访问[候选模型](src/catalog.ts)中的至少一个。仅配置 API Key 不适用。

```sh
pi install git:github.com/TAOMA-06/model-router
pi --model router/auto
```

已有 Pi 会话可以 `/reload`，再用 `/model` 选择 `router/auto`。输入 `/auto status` 检查当前偏好。**不要同时加载另一份 `router/auto` 扩展。** 只想临时试用时，在仓库根目录运行 `pi -e ./index.ts --model router/auto`，无需安装 npm 依赖。

| 命令 | 用途 |
| --- | --- |
| `/auto` · `/auto status` | 打开模式菜单或查看当前设置 |
| `/fast` · `/auto 1` | 速度优先；复杂任务仍可升级 |
| `/balance` · `/auto 2` | 默认；权衡能力需求、上下文和切换成本 |
| `/performance` · `/auto 3` | 质量优先；优先选择 Astra，复杂任务增加推理强度 |
| `/auto review on` · `/auto review off` · `/auto review status` | 开启、关闭或检查当前会话的额外复核 |

这些命令不改变 `service_tier`，也不会覆盖手选的物理模型。档位随会话分支保存，复核开关不写入会话历史。

## 一次任务如何路由

1. **识别当前阶段。** 以用户请求为准，解析 Pi 展开的技能、已注册的技能描述和后续追问。例如在方案访谈中说“先别改”，不会被当作实施授权。读取技能不等于执行技能。
2. **选择可用模型。** 考虑推理、编码、排障、工具协调、风险及不确定性，检查订阅、图像支持与上下文余量。候选为 `gpt-6.3-astra`、`gpt-6.2-sol`、`gpt-6.1-terra` 和 `gpt-6-luna`。可用性取决于 Pi 注册表和账号；不会下载模型。
3. **根据进展调整。** 工具轮通常保留当前模型。连续受阻时可以提高推理强度或换模；恢复后可降档。缓存读取量只作为信号，不保证命中或节省额度。

已有 `lmstudio` 分类提供方时，插件可调用其分类模型辅助判断；没有时使用内置规则。分类扩展、模型及服务均不随本仓库安装。分类输入可含截断的任务文本、技能说明和近期可见上下文，请仅使用可信服务。

## 复核与数据边界

**额外复核默认关闭。** 开启后，普通任务仍走单模型。符合条件的高风险编辑可由 Balance 请求一位审查者，Performance 最多并行请求两位。Fast 和子任务不自动复核。复核及后续修订会消耗订阅额度。

- 只有成功编辑并取得非空结构化 diff 才可能发起复核。审查者接收裁剪后的任务、变更片段、检查计数和可见草稿，没有工具权限。仅允许预定义问题类别触发一次修订；超时或无效结果不算通过。
- 敏感标记过滤不能保证移除所有秘密。敏感项目启动前设置 `PI_FUSION_REVIEWS=0` 可禁止额外复核；`PI_FUSION_REVIEWS=1` 则默认开启。关闭不会撤回已经发出的请求。
- 路由元数据默认写入 Pi agent 目录下的 `logs/router-decisions-YYYY-MM-DD.jsonl`，可用 `PI_ROUTER_AUDIT_LOG=0` 关闭。`virtual-router:routed` 表示已提交的路由；`pi-fusion:review` 返回复核结果，注意 `incomplete` 字段。

## 扩展与卸载

自定义入口可从 [index.ts](index.ts) 导入 `createFusion`，通过 [FusionPlugin](src/contracts.ts) 追加技能映射、提高需求下限、否决额外复核或监听已提交的决策。自定义入口和默认入口二选一。插件与 Pi 同进程，只加载可信代码。

```sh
pi remove git:github.com/TAOMA-06/model-router
```

卸载后重新启动 Pi 或 `/reload`，选择其他可用模型。此项目与 Pi、OpenAI 均无官方隶属关系。

[MIT License](LICENSE)
