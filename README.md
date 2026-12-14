# Model Router for Pi

选一次 `router/auto`，由 Jev 判断下一步用哪个模型、投入多少推理。Pi 负责实际请求和会话状态。单文件扩展，不修改 Pi 内核，不安装守护进程。

*An unofficial Pi extension that lets Jev choose the model and reasoning effort for each task. Generation uses a ChatGPT subscription. TypeSafe classification is a separate service and may incur charges.*

## 安装与使用

需要 Node.js 22.22+ 和 Pi 1.10.x。用 Pi 的 `/login` 登录 OpenAI ChatGPT 订阅；仅有 OpenAI API key 不适用。启用智能分流还需要在 Pi 配置 TypeSafe（`/login` → TypeSafe）。**Jev 分类不包含在 ChatGPT 订阅中，可能单独计费。**

```sh
pi install git:github.com/TAOMA-06/model-router
pi --model router/auto
```

已安装 Git 版时用 `pi update --extensions` 更新。重启 Pi 或执行 `/reload`，再用 `/model` 选择 `router/auto`。只想试用可在仓库目录运行 `pi -e ./index.ts --model router/auto`。不要同时加载两份路由器。

输入 `/jev-why` 查看当前分支最近保存的模型、强度、来源和上下文预算。`jev` 表示采用分类结果，`sticky` 表示沿用，`no-jev`、`private`、`jev-error` 等表示未调用或未取得有效决策。路由记录不代表上游生成成功。

## 路由方式

| 生成模型 | 提供给 Jev 的能力描述 |
| --- | --- |
| `openai/gpt-6.3-astra` | 默认主力，处理开放问题、长程工程、架构和疑难排障 |
| `openai/gpt-6.2-sol` | 边界明确的编码、实现和测试 |
| `openai/gpt-6.1-terra` | 视觉操作、文档综合、独立静态审查 |
| `openai/gpt-6-luna` | 提取、简单查询、机械整理 |

- 新请求由 `jev-1.14.0` 同时判断模型、推理强度和任务上下文预算。工具续步可以升档，也可以恢复强度；普通成功读取和无新工具结果的续步通常沿用原选择，不按关键词或失败次数打分。
- 实际模型和推理档位由 Pi 校验。虚拟选择显示的 `medium` 不会锁住实际强度。Astra、Sol 不支持 `off`，会使用 `low`。显式 AstraPlan 阶段固定模型时仍可调整强度。
- 分类超时预算 2 秒，不重试分类。无 Jev 或判断失败时，新任务默认 `Astra medium`，续步保留当前选择；自动重试复用失败请求的模型和强度。摘要等旁路使用 `Astra medium`。目标不可用或上下文余量不足时可能停止，不回退到 API key。
- 只处理选中此虚拟模型的请求。不会启用额外评审、修改权限或替你切换全局默认模型。

## 数据边界

配置 TypeSafe 后，分类请求会发至 TypeSafe 云端。输入包括截断的用户任务、技能名、图像存在标记、上下文规模、候选模型、当前强度及近期工具类别与成败。新用户轮还可包含截断的前一条用户请求与可见回复片段。不会专门附上工具命令、原始回执、图片或隐藏思考。用户粘贴的代码或可见回复引用的内容仍可能包含敏感信息；标记检测不等同于脱敏。禁止外发的任务请手选物理模型，不要启用此路由。

## 从 0.1 迁移

入口仍为 `router/auto`。0.2 使用 Jev 取代旧规则引擎，移除旧档位菜单、`/fast`、`/balance`、`/performance`、`/auto review` 和 `createFusion`。已安装过独立测试入口 `router/auto-jev` 的用户，应先停用该副本。原实现可从 [旧提交](https://github.com/TAOMA-06/model-router/tree/c1ee386e70ffae2f35e3e31a602595b111ba923b) 查看。

## 测试与卸载

安装上述两个 Pi peer dependencies 后运行 `npm test`。测试使用 SDK 内置模型目录和模拟分类结果，不访问真实账号，不评估云端分类质量。上下文预算提示能否直接参与压缩取决于宿主版本，最终以 Pi 的物理模型窗口为准。

```sh
pi remove git:github.com/TAOMA-06/model-router
```

卸载后重新启动 Pi 或执行 `/reload`，选择其他可用模型。本项目与 Pi、OpenAI、TypeSafe 均无官方隶属关系。

[MIT License](LICENSE)
