# AGY Bots v0.2 设计方案：类 Dots 两层总管架构

> 对应架构定位：把 OpenAI「上层 Dot 总管 + 底层 Codex 编码线程」的两层协作模型落进 Antigravity Desktop，同时吸收 `OpenMausBot` / `DS-Bot` 的透明可编辑 Markdown 记忆与可选专职副手。

## 1. 定位与层级翻转（v0.1 vs v0.2）

| 维度 | v0.1（当前已完成底座） | v0.2（两层总管架构） |
| :--- | :--- | :--- |
| **层级关系** | Bot 与普通 AGY 会话平级，本质是带人设提示词的聊天框 | **上层总管 Bot（对标 Dots）** 统筹目标，**底层原生 AGY 会话（对标 Codex）** 承担具体写码与排障 |
| **记忆作用域** | 按单 Bot 静态注入首轮 | 跨仓库主线全局记忆 + 底层完工后自动沉淀 |
| **调度能力** | 仅支持人工点发送开单一会话 | 总管通过 MCP 调度工具主动新开、续接、巡检并汇总多条底层 AGY 会话 |
| **监督视角** | 花名册 + 简单收件箱 | **Activity 活动面板**（进行中 / 已排程 / 已完成 / 待拍板） |
| **动作边界** | 无显式分级 | **三档行为规则（Custom Rules）** 明确自动执行、先问后做与禁止越权边界 |

## 2. 两层运行架构

```text
用户（在 Antigravity 左侧栏只和上层总管说目标，不用自己切仓库找会话）
↓
AGY Bots 上层总管（跨项目 Markdown 记忆 + 三档行为规则 + 调度大脑）
↓  [轻量问答/查记忆/定方向：总管直接秒回，不触发派单]
↓  [重活：具体仓库改码 / 跑测试 / 长耗时调研]
调用调度工具（delegate_agy_task）通过 ConversationService + agentapi 派单
↓
底层原生 Antigravity 会话（支持多仓库并行工作，用户可随时点击接管）
↓
Activity 活动面板实时追踪 runState 与 toolStepsCount
↓  [状态由 RUN_STATE_RUNNING 变为 IDLE 或待确认]
完工回流引擎自动提炼摘要卡片推送回总管流，并更新跨项目记忆
```

## 3. 五大核心机制

### 3.1 防「传话筒税」分流原则

为避免总管退化成白烧冷启动 Token（单轮约 `31k input_tokens`）的中间传话筒，严格执行两类分流：

- **总管直接处理（零派单）**：记忆读写、全局多项目进展汇总、方案对齐、轻问答与决策拆解，直接在当前会话回复。
- **派给底层原生 AGY 会话**：需要深入单个代码仓改文件、跑编译/单测、读大量源码、或需要多路并行异步推进的任务，才由总管拆成自包含目标派发到底层。

### 3.2 默认「1 总管」+ 可选「专职副手」

- **默认入口减负**：默认置顶 1 个全局总管分身（`Chief / My Dot`），日常只对这一个总管说话即可。
- **可选专职副手**：保留如 `周报助手`、`PR 审查官`、`调研员` 等专职角色与各自的 `<dataDir>/memory/<botId>.md`，总管既可直接派普通底层 AGY 会话，也可把固定高频工作转交对应专职副手。

### 3.3 总管调度工具契约（MCP Tools 分层）

严格区分 **UI 内部工具**（`_meta.ui.visibility = ["app"]`，供前端面板渲染与增删改）和 **总管模型可调用工具**（模型可见，用于真正指挥底层会话）：

| 工具名 | 职责 | 关键参数与返回 |
| :--- | :--- | :--- |
| `delegate_agy_task` | 新开或续接指定仓库的底层 AGY 会话 | `{ botId, projectId?, conversationId?, title, prompt, model? }` -> 返回底层 `conversationId` 并记入 Activity 账本 |
| `list_delegated_runs` | 拉取当前或全部总管派出的任务台账 | `{ botId?, status? }` -> 按运行中 / 已完成 / 待确认返回状态与最新步数摘要 |
| `read_run_result` | 穿透读取某条底层 AGY 会话的最新进展与末尾回复 | `{ conversationId, tailCount? }` -> 解析 `transcript.jsonl` 给出精炼结果供总管汇总 |
| `update_bot_memory` | 将跨项目关键决策与阶段结论写入总管记忆文件 | `{ botId, section, appendText }` -> 原子更新 `<dataDir>/memory/<botId>.md` |

### 3.4 Activity 活动面板、无缝接管（Handoff）与完工回流

1. **Activity 活动面板**：在工作区主视图新增/升级 Activity 分区，按「进行中 / 已排程 / 已完成 / 待拍板」展示所有派出的原生 AGY 会话、所属仓库、耗时与最近工具步数。
2. **无缝接管（Handoff）**：派出的底层会话就是标准的 Antigravity 原生会话（带 `agy-bot`、`bot:<id>` 与 `delegated-by:<chiefId>` 标签）。代码写到一半需要人工介入时，直接点开原生会话微调，改完回到总管后总管通过 `read_run_result` 即可衔接全部上下文。
3. **完工自动回流**：服务端监控已登记的活跃派生会话。当 `runState` 从 `RUN_STATE_RUNNING` 变为 `RUN_STATE_IDLE` 时，自动抽取最后一条 `PLANNER_RESPONSE` 摘要写入活动记录，标记未读并在总管面板弹出回执卡片等待验收。

### 3.5 三档行为规则（Custom Rules）

每个 Bot 档案显式配置三档可编辑规则并注入系统约束与操作校验：

1. **无需询问直接执行**：只读查代码、查 git 历史、查日志、跑只读测试与检索记忆。
2. **执行前先询问确认**：跨仓批量改码、新建工作流任务、调用外部写入工具。
3. **必须由用户亲自执行**：`git push`、发送外部 IM/邮件、删除不可逆数据、修改生产配置。

## 4. 非目标与扩展边界

- **不重造云机与沙箱**：MCP App 运行在宿主隔离 iframe（单页上限 `10 MiB`）内，不自研虚拟桌面或进程容器；也不通过 raw iframe 硬嵌 `OpenMausBot`（其服务端显式返回 `frame-ancestors 'none'` 与 `x-frame-options: DENY`）。
- **Runner 抽象预留远端能力**：将底层派单与状态拉取抽象为统一 `Runner` 接口：
  - 默认 `LocalAntigravityRunner`：直接调用本机 `ConversationService` + `agentapi`，配合 Antigravity Desktop 的 `Keep computer awake` / `Run in background` 后台运行。
  - 预留 `RemoteRunner`：后续如需合盖 24x7，可插拔对接海外 VPS 上的 `agy --remote-agent` 或 `OpenMausBot Bot API`（`/hooks/api/bots/<botId>/messages`），上层 UI 与 Markdown 记忆模型零改动。

## 5. 演进路线

- **v0.1（已完成）**：独立 MCP App 底座、花名册 CRUD、独立 Markdown 记忆、单轮建单与 `agentapi send-message` 续聊。
- **v0.2（下一目标）**：总管 4 个调度 MCP 工具、Activity 活动面板、原生会话无缝 Handoff、完工回流卡片与三档行为规则。
- **v0.3（按需演进）**：原生 `Automations` 定时巡检联动、可选远端 VPS `RemoteRunner` 接入。
