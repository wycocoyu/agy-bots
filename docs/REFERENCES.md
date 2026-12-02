# 竞品架构参考与 AGY Bot 必要性分析

围绕「联系人花名册形态 + 云机沙箱 + IDE 内嵌 Bot」赛道的闭源产品、开源主力工程与底层技术对照。所有代码路径、命令与规格均核对自 2026-12 实查记录。

## 1. 竞品与参考项目一览

| 项目 / 产品 | 形态与定位 | 核心特征 | 与本项目关系 |
| --- | --- | --- | --- |
| **OpenAI Codex Cloud + Dots** | 桌面端整合 Chat / Codex / Dots | 持久云 VM、浏览器与桌面控制、4,000+ 连接器；`codex-cli 0.170.0` 内置 `codex cloud exec\|status\|list\|apply\|diff` | **大厂标准答案**（云端异步执行 + Diff 一键回流本地） |
| **Anthropic Claude Duet** | Pro/Max/Ultra 常驻助手 | 独立云 VM + 专属浏览器 + 早报监控 + 外部动作审批门 | 同赛道闭源对照 |
| **xAI Grok Bot** | 团队共享云电脑 Bot 花名册 | 命名角色同事共享云端环境与浏览器 | 联系人花名册 UI 源头 |
| **Meta Muse / Manus Cue** | 个人云 VM / 自带号卡自主体 | 长驻后台执行日常与跨应用事务 | 消费级/全自主对照组 |
| [milind-soni/OpenMausBot](https://github.com/milind-soni/OpenMausBot) | 开源桌面端 + 自托管中继（29.8k★，Apache-2.0，Fork 至 [wycocoyu/OpenMausBot](https://github.com/wycocoyu/OpenMausBot)） | **已内置完整 Google Antigravity 驱动**、三档算力（本机 / BYO-VPS / `boat.dev`）、`bubblewrap` 沙箱、审批流与无头 CLI | **头号开源架构标杆**（重型能力直接复用即可，不重造） |
| [Fei-Craft/DS-Bot](https://github.com/Fei-Craft/DS-Bot) | DeepSeek Harness（DSH）插件 + 独立桌面端 + Docker（9,598★，Apache-2.0）；邻近有 `MJ-CJM/DSH-Bot`（140★）与 `kadaliao/dsh-bots`（76★） | 依托 DSH 开源 Cordis 微内核，原生整合主控 Chief、群聊 `@` 与共享任务板、私密 Bot、独立 Cookie 浏览器、Local Agents（含 Antigravity）、8 通道 IM 与 Noise IK 手机端 | **宿主内生型 Bot 标杆**（IM 通道与群聊任务板本地全开放） |
| [Blackman99/deskfolk](https://github.com/Blackman99/deskfolk) | 多 CLI/ACP 任务看板桌面端（104★，MIT） | 统一调度 Claude Code、Codex、Grok、Antigravity、OpenCode、ZCode | 多引擎看板交互参考 |
| [sandbox-quantum/switch](https://github.com/sandbox-quantum/switch) / [deepcoldy/botmux](https://github.com/deepcoldy/botmux) | 团队 IM 多 CLI 网关（5,028★ / 2,259★） | 把各家编程 CLI 接入 Slack / Discord / 飞书群聊协同 | 外部 IM 接入替代路线 |
| [tokyoweb3/LazyGravity](https://github.com/tokyoweb3/LazyGravity) / [ardiannurcahya/antigravity-cli-telegram-bot](https://github.com/ardiannurcahya/antigravity-cli-telegram-bot) | 专用 AGY 遥控 Bot（244★ / 92★） | CDP 控屏或包装 `agy` CLI 供手机 Telegram/Discord 远程发指令 | 移动端遥控对照 |

### 1.1 四家核心产品思想对照

| 维度 | OpenAI Dots (+ Codex) | xAI Grok Bot | OpenMausBot | DS-Bot (DSH) |
| --- | --- | --- | --- | --- |
| **组织思想** | 单总管分层派单 | 横向专职花名册 | 花名册 + `Chief` 总管 | 花名册 + `Chief` 总管 |
| **指挥对象** | Codex 编码线程 | 共享云电脑工具 | 多家 CLI 与云机 | 模型与本地 CLI |
| **监督界面** | Activity 活动面板 | 联系人聊天流 | 房间屏幕 + 审批卡 | 群聊 + 共享任务板 |
| **核心短板** | 封闭生态与黑盒向量记忆 | 锁定 xAI 云端 | 缺国内原生 IM 通道 | 无 OS 级强沙箱 |

- **OpenAI Dots (+ Codex)** 走「减负分层」路线：只给用户一个全局总管分身，由总管自动判断何时新开或续接底层 Codex 编码线程，在 Activity 面板集中交账。
- **xAI Grok Bot** 走「横向通讯录」路线：把 AI 拆成多个固定岗位的同事共用一台云电脑，用户自行挑选联系人对话。
- **OpenMausBot** 走「重基建 + 混合调度」路线：兼采花名册与 `Chief of Staff` 总管，把 Antigravity / Claude / Codex 当成底层员工，重心押在 OS 级 `bubblewrap` 沙箱、凭据隔离与云桌面。
- **DS-Bot (DSH)** 走「宿主内生 + 混合调度」路线：同样配 `Chief` 与群聊，依托 DeepSeek Harness 开源 Cordis 微内核，重心押在本地免费的共享任务板、独立 Cookie 浏览器与 8 通道 IM 开箱即用。

---

## 2. `OpenMausBot` 源码级架构拆解

实读 `milind-soni/OpenMausBot` 仓库源码与 `docs/` 后，它之所以和普通聊天套壳完全不同，靠的是下面五层真实工程设施：

### 2.1 原生内置 Google Antigravity 驱动（60+ 相关文件）

- **文档与驱动入口**：`apps/docs/content/docs/providers/antigravity.mdx`、`server/drivers/antigravity.ts`、`server/drivers/antigravity-acp.ts`、`server/drivers/antigravity-native-login.ts`。
- **官方 ACP + `agy` CLI 1.5+ 双形态支持**：直接拉起 Google 官方 `agy` CLI（macOS ~220 MB / Linux ~275 MB）或 Classic ACP 运行时（`agy_acp_server`），不依赖私有逆向接口。
- **多账号与配置隔离**：每个 Google 账号实例独占私有 `GEMINI_HOME`、Token 与设置文件，互不顶掉终端已有 `agy` 登录；MCP Server、工具权限与技能按单次会话动态挂载，**不改写用户全局 Gemini 配置**；支持远端部署时回贴 OAuth 重定向 URL 完成登录。

### 2.2 `Bot Box` 进程级沙箱（`docs/bot-box.md`、`server/bot-box/`）

Linux 托管环境下，每轮 Bot 执行（含派生 Shell 与 MCP 子进程）全部跑在无特权 `bubblewrap` 容器内：

- **凭据遮罩（`sign-in-masks.ts`）**：只暴露当前回合使用的账号凭据文件，其余引擎与账号的登录文件映射为空白只读文件，且整条父目录路径只读绑定防止改名绕过；Data 目录（`messages.db`、`config.json`）在容器内为空。
- **TCMalloc 运行时坑**：专门只读保留 `/sys/devices/system/cpu/possible` 与 `online`，否则 Google Antigravity 的 TCMalloc 运行时会在启动时直接 `exit 134` 崩溃。
- **双门控网络（`egress-gate.ts` + `harness-gate.ts`）**：容器内网络命名空间仅保留 loopback；出站流量统一走代理并按解析后 IP 拒绝本机、内网、链路本地与云厂商 Metadata 地址防 SSRF；宿主机回调端口只放行带单轮令牌的 `/api/internal/` 路由，其余一律 `403`。

### 2.3 三档算力与「云机」实现（`docs/byo-vps.md`、`docs/computer-use-integration.md`）

1. **本机桌面控制（Host Control）**：明确拒绝 Python `computer-server` 与 `cliclick` 等外挂工具，直接由 Electron 主进程拉起嵌入式 `cua-driver`（保证 macOS TCC 辅助功能/录屏权限归属正确的宿主进程）。
2. **自建 VPS 云桌面（BYO-VPS）**：**Agent 进程仍留在本机**，仅通过本机 `docker -H ssh://<alias>`（复接 SSH `ControlMaster` 长连接）在远端 Linux VPS 上拉起受控 Cua 桌面容器；查看画面时仅在本地随机 `127.0.0.1` 端口建 noVNC 隧道，**VPS 侧零公网端口暴露**。
3. **托管云机（`boat.dev`）**：提供持久化 Ubuntu Linux 虚拟机、SSH/Docker 环境、60fps 虚拟桌面以及磁盘快照快速分叉（Disk Forking），支持合盖后 24x7 后台运行。

### 2.4 权限分级与克制设计（`docs/approval-levels.md`、`DESIGN.md`）

- **自读零打扰**：Bot 用纯只读命令或工具读取自己的 `SOUL.md`、记忆、技能与自身会话目录时永不弹审批。
- **权限只降不升（`server/host/spawn-level.ts`）**：从受限对话、访客对话、Webhook 或定时任务派生出来的子会话自动受限，无法借子代理提权。
- **无头自动化 CLI（`docs/headless-cli.md`）**：提供 `openmausbot team apply` 与 `openmausbot run "..." --export` 接入脚本与 CI。
- **设计纪律（`DESIGN.md`）**：强调 `Calm by default`（静默态不靠徽章和闪烁抢注意力）、对用户讲人话（用「AI」「云桌面」替代「Engine」「VM」）、不堆砌全局开关。

---

## 3. `DS-Bot` 核心能力与 `OpenMausBot` 八项源码逐项核对

围绕用户关注的 `Fei-Craft/DS-Bot` 8 项核心能力，逐项核对 `milind-soni/OpenMausBot` 源码与文档现状：

| 能力项 | `Fei-Craft/DS-Bot` 实现 | `OpenMausBot` 源码核实结果 |
| --- | --- | --- |
| **1. 主控 Chief（拉群建队友）** | 内置 `Chief` 负责创建与管理成员、团队与群聊 | **已做**：`server/chief-of-staff.ts` 实现 `create_bot`、`coordinate_bots`、`list_team_library`，并内置防 `@everyone` 扇出机制 |
| **2. 群聊 `@` 并行分工 + 共享任务板** | 全版本开放群聊 `@`、共享记忆、工作目录、`group_task` / `group_todo` 与 `/goal` | **半开放**：Rooms 与 `coordinate_bots` 全版本可用；**Team Board 任务板仅付费 Team Cloud 开放，本地与自托管返回 404**（`docs/team-board.md`） |
| **3. 私密 Bot 隔离目录** | 独立工作目录、记忆与历史逻辑隔离，明确标注非 OS 沙箱 | **已做且更重**：Linux 托管环境提供真 OS 级 `bubblewrap` 沙箱与凭据遮罩（`docs/bot-box.md`）+ 工作区可见性控制（`server/bot-visibility.ts`） |
| **4. 独立 Cookie 浏览器** | 每 Bot 独立浏览器，桌面端支持导入 Chrome/Edge/Safari/Brave/Arc/Firefox/Zen Cookie | **已做（无本机导入）**：每 Bot 独立 Chrome / Chrome for Testing profile（`server/bot-browser-profile.ts`、`docs/browser-packaging.md`），严格不触碰用户个人 Chrome profile |
| **5. Local Agents（含 Antigravity CLI）** | 直连 Claude Code、Codex、Cursor、Antigravity 等本地 CLI（不混用团队共享工具） | **已做且更深**：接入全系 CLI，其中 Antigravity 单独做了 60+ 文件深度适配（`server/drivers/antigravity.ts`、独立 `GEMINI_HOME`、TCMalloc 适配） |
| **6. 8 通道 IM（微信/飞书/钉钉/企微/QQ/TG/Discord/Slack）** | `Settings → Connect → IM` 原生内置 8 大 IM 通道 | **未做（明显短板）**：Slack 路由仅官方 Cloud 启用且本地/自托管返回 404（`docs/team-slack.md`），全仓无微信、飞书、钉钉、QQ、Telegram 原生接入（仅可借 Composio 工具或外接 `Bot API`） |
| **7. 手机端到端加密直连** | Noise IK 加密出站直连（免公网 IP/端口） | **已做**：`openmausbot serve --relay` 走 MausBot Relay 端到端加密扫码配对（`docs/phone-relay-server.md`） |
| **8. Docker 部署（NAS / Linux 合盖 24x7）** | 提供 `docker/README.md` 跑通服务端常驻 | **已做且带沙箱自检**：`docs/deploy-vps.md` + `deploy/install.sh` 自动配 Caddy、AppArmor、seccomp 与 `compose.box.yaml` 沙箱自检 |

---

## 4. 对比矩阵：为什么「云机 + 沙箱 + 主动触发」才是分水岭

| 维度 | `agy-bots` v0.1（当前本地壳） | `OpenMausBot` + Antigravity 驱动 | `Codex Cloud` / `Dots` |
| --- | --- | --- | --- |
| **执行计算位置** | 仅本机 Antigravity 进程 | 本机 / 本地 VM / BYO-VPS / `boat.dev` | OpenAI 托管持久云 VM |
| **合盖不断电** | 不支持 | 云端或 VPS 模式支持 | 原生 24x7 支持 |
| **多模型混编** | 仅 Antigravity 模型池 | Claude / Codex / Grok / Antigravity / API 混用 | GPT / Codex 体系 |
| **工具与凭据隔离** | 共享本机全套全局工具与登录 | 按 Bot 选工具、`bubblewrap` + 凭据遮罩 | 云沙箱天然隔离 |
| **浏览器与桌面接管** | 依赖本机内置浏览器 | Cua 独立桌面 + 实时屏幕预览 + 接管 | 云端自带浏览器与桌面 |
| **代码回流方式** | 本身就在本地工作区 | Git / 工作目录共享或导出 | `codex cloud apply` 一键合入 |
| **维护体量** | 极薄 MCP App（数个文件） | 全栈 Electron + Server + Relay（数百文件） | 官方托管零运维 |

---

## 5. 终极判断：怎么做 AGY 的 Bot？到底有没有必要做？

### 结论 1：如果你的目标是「云机 + 24x7 巡检 + 多模型协同」，**0 必要自己从头做**

`OpenMausBot` 已经把 **Google Antigravity 驱动（60+ 文件）**、**多账号 `GEMINI_HOME` 隔离**、**`bubblewrap` 沙箱**、**Cua 桌面控制** 与 **BYO-VPS Docker 隧道** 全套写完了。你真需要这套能力时，直接下载或运行 `OpenMausBot` 并选用 `Google Gemini (Antigravity)` 模型即可，自己再写一套纯属巨大沉没成本。

> **AGY 内嵌对接技术边界（已源码核实）**：不能用原始 `<iframe>` 把 `OpenMausBot` 网页硬塞进 Antigravity 侧边栏，其 `server/static-files.ts` 第 22 行显式返回 `frame-ancestors 'none'` 与 `x-frame-options: DENY`。若需从 Antigravity 左侧栏控制部署在 VPS 上的 `OpenMausBot`，应保持 `agy-bots` 作为薄前端外壳，通过 `docs/bot-api.md`（`POST /hooks/api/bots/<botId>/messages`）对接远端引擎。

### 结论 2：`agy-bots` 内嵌插件唯一成立的窄定位

只有当以下三个条件**同时成立**时，在 Antigravity 左侧边栏放一个薄壳插件才有意义：

1. 你主力时间都在 **Antigravity Desktop** 写代码，不想为了几个常用角色多开第二个重型桌面客户端。
2. 你只需要在当前代码工作区里按「固定人设 + 独立 Markdown 记忆 + 聚合会话」组织常用工作流（如周报整理、PR 审查、调研）。
3. 愿意只依赖 Antigravity 自身运行时，不追求跨模型混跑或虚拟云桌面。

### 结论 3：若继续演进 `agy-bots`，什么是正确做法、什么必须砍掉

| 方向 | 建议动作 | 理由与原生落点 |
| --- | --- | --- |
| **定时主动推送进收件箱** | **值得做**（下一阶段唯一高价值增量） | 复用 Antigravity 原生 `Automations`（`sidecars/<id>/sidecar.json` 的 `builtin: "schedule"` + `agentapi`）到点自动产出并亮未读，告别「只能等人开口」 |
| **远程执行 / 脱离本机** | **只对接原生入口，不自造轮子** | 复用 `agy --remote-agent` 或在远端 Linux 直接跑开源工具，绝不自研云机调度 |
| **按 Bot 隔离全局配置** | **克制或止步** | MCP App 运行在宿主隔离 iframe 内，无法像宿主级应用那样为单条对话动态裁剪 Antigravity 全局 Rules/Skills |
| **虚拟桌面 / 权限弹窗代理** | **坚决砍掉** | 与 Antigravity 宿主自身权限面板和内置浏览器直接冲突，且 MCP App 单文件 HTML 上限 10 MiB，维护收益为负 |
