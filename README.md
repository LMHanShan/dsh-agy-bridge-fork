> **Fork 声明**
>
> - 本仓库为 [xty13114150041/dsh-agy-bridge](https://github.com/xty13114150041/dsh-agy-bridge) 的个人维护 Fork（包名：`dsh-agy-bridge-fork`，版本：`0.2.0-fork.1`）。
> - 上游基线 commit：`38d2ac0c74b100164fb33ad705091799a277a4a9`。
> - 相对上游的本地修复分布在 5 个文件：`client.js`、`host.js`、`adapter.js`、`model.js` 以及 `storage.js`（Windows 并发迁移修复，详见提交记录与 diff）。
> - 安装 spec：`github:LMHanShan/dsh-agy-bridge-fork#main`
> - **冲突提示**：本 Fork 保留了 `cordis.patch.yml` 中的插件 `id: dsh-agy-bridge` 与 `preset-agy` 条目，**不可与上游 `dsh-agy-bridge` 同时安装**；切换前请先在 DSH 插件管理页卸载旧版 `dsh-agy-bridge`。

---
# dsh-agy-bridge

中文 | [English](README.en.md)

**这是界面桥，不是反向代理。** 它在 DeepSeek Harness（DSH）里为本机已登录的官方 Google Antigravity CLI（`agy`）提供会话界面，通过公开的 [Agent Client Protocol（ACP）](https://agentclientprotocol.com/) 与 `agy acp` 在本地通信。插件不读取、导出或转发 agy 的登录凭据，不提供独立 HTTP 或 OpenAI 兼容端口，也不把 agy 作为服务开放给其他程序或网络。

用户自己的 agy 账号承担模型用量和额度；工具、工作区信任与原生权限由 agy 管理。DSH 提供会话界面、历史管理和审批入口。**本项目非官方，与 Google 无关联。** Antigravity、Gemini 等商标归各自所有者。请遵守 Antigravity 的服务条款。

## 安装

1. 安装官方 Antigravity CLI，在终端运行 `agy --version` 检查。若需登录，运行 `agy` 或 `agy acp --login`；授权在 CLI 完成。
2. 下载或克隆本仓库。在 DSH 打开 **插件 → 添加插件**，选择本地 `dsh-agy-bridge` 目录；不需构建或运行安装脚本。按 DSH 提示刷新或重启。
3. 新建一条对话，建议使用空测试工作区。选择 **Google Antigravity CLI → agy-Gemini 4 Neon**，把思考强度设为 **Low**。可以先问一句“只回复 OK，不要用工具”。

## 使用

### 模型、用量和界面设置

- 模型选择器按模型族显示，只有实际可选的思考档位才会显示。没指定时优先用 `Medium`（中），模型没有 `Medium` 时再用最高的常规档（`High`、`Low`），只有 `XHigh` 时使用 `XHigh`。单档和无档模型不额外提供控件。旧会话里的完整模型 ID（如 `gemini-3.8-flash-low`）保留原档位。
- 打开 **设置 → Antigravity CLI**。版本、额度和模型目录各自刷新；加载期间可先看到设置和上次成功读取的数据。订阅方案通过 ACP 获取一次后固化保存在本地（不再重复查询），如需在升级/切换方案后更新，点 **刷新订阅方案** 按钮即可立即重查。登录状态以 `/usage` 返回有效数据为准。
- **模型显示管理**默认全选，可隐藏模型而不改变正在用它的会话。至少保留一个；点 **全选（恢复默认）** 后保存可恢复完整列表。
- 模型在选择器里显示为 `agy-` 加原名（如 `agy-Gemini 4 Neon`），内部模型 ID 不变。
- agy 的思考、工具调用和答案按先后分成独立的块：每个工具只占一行：读取、写入、修改文件显示为可点击的绝对路径链接，命令显示命令行（多行命令只取第一行），agy 的任务清单（`update_steps`）同步到 DSH 任务栏，工具行只显示一句进度摘要（同步失败时才显示为勾选列表）；只有失败、取消或命令退出码非 0 才额外标注。agy 回答里的 `file://` 链接和含空格的路径会自动改写成 DSH 能点开的写法。
- 插件自带 **Antigravity CLI** 智能体模式（无 DSH 提示词、工具和说明文件）。hooks 等全局插件仍然生效；用 agy 模型时手动选它即可。
- 使用 agy 模型或 Antigravity CLI 模式时，对话右上角的会话浮窗（Session 面板）内会显示额度区块（检测到订阅方案时标题自动显示方案名，如 **Google AI Pro** / **Google AI Ultra**，否则回退显示 **agy 额度**）。主面板紧凑展示 Gemini、Claude/GPT 两组 5 小时和每周剩余百分比；鼠标悬停在任一模型组上可弹出详情悬浮卡片，查看进度条与重置倒计时/本地时间。额度结果会缓存在本地与内存（10 分钟内反复开关浮窗直接秒开复用缓存，不会重复查询；重置时间到达或有新对话完成后自动刷新）；浮窗展开期间，每轮回复结束后延迟 2 秒自动刷新（60 秒最小节流），同时保留手动刷新按钮可随时强制重查。
- 输入、缓存、输出和思考 token 取自 agy 的用量上报，上下文占用取自 agy 的 `usage_update`。agy 在工具回合里会把多步用量累加，插件会把输入和缓存按比例折算到真实上下文大小，让上下文环与 CLI 一致，输出 token 不折算。
- agy 的提问（`ask_question`）会显示成 DSH 自带的提问卡片，支持单选、多选和自由输入；跳过则告诉 agy 用户跳过。子代理会话和辅助调用里不弹卡片。需要 agy 1.5.8 或更高。
- 输入框左侧有「插话」下拉（仅 agy 会话显示，按会话记忆，重启 DSH 后恢复为排队）。agy 回答过程中发送消息时：**排队**＝等本轮结束再发；**并入**＝作为第二条 prompt 送进当前回合（agy 1.5.0 起支持），不取消、不杀工具，agy 做完手头的工具后处理，agy 正在等审批时自动退回排队；**打断**＝立刻取消当前回合再发，会中断正在执行的工具，已做的改动不会回滚。
- **在对话中显示 agy 工具活动**默认开启。关闭后不显示思考区里的工具进度（任务清单仍同步到任务栏），但审批及提示不变。**agy 可执行文件路径**可留空，先探测 `~/.local/bin/agy`，再从 `PATH` 查找；手填请用本机的可信绝对路径（可使用 `~/`）。更改路径会关闭现有 ACP 进程，下次请求再启动。

### 权限和工作区

- agy 的工具权限请求通常由 DSH 原生审批。标准的“允许一次 / 拒绝”使用原生卡；额外选项（如“始终允许”）沿用 agy 提供的选项，由 agy 记忆。超时（2 分钟）、审批不可用或非交互调用不会放行。取消对话会发 `session/cancel` 并撤回待答权限。
- 在 DSH 聊天输入区选 **完全权限** 时，插件会自动选 agy 请求中的“允许一次”（如果提供），并在思考区提示（显示工具活动时该提示与工具行重复，会省略）；关闭工具活动显示也不隐藏该提示。DSH 的实验性 **Auto review** 只审查 DSH 工具，agy 的请求在该预设下仍走普通审批。**DSH 沙箱不约束独立的 agy 进程。**
- 新会话沿用 agy 默认模式，不传 `--dangerously-skip-permissions`。用聊天输入区的 **agy 模式** 或 `/agy-mode <default|accept-edits|auto|plan>` 切换；不带参数可查看当前模式。主动选择的模式会在重连或重建时恢复。`accept-edits` 与 `auto` 可能让 agy 自己放行某些操作；只有 CLI 发出的审批请求才会经过桥接。
- ACP 使用当前 DSH 会话的工作目录。插件不修改 `trustedWorkspaces`；如遇信任错误，请在同一目录打开 agy 检查。能建立会话不表示该目录或工具已被信任。

### 命令和历史

- `/usage` 或 `/quota`：查询剩余额度，不调用模型。命令使用 DSH 主机时区，设置页使用浏览器本地时区。
- `/agy`：查看 agy 公布的命令。`/agy <command> [args]` 将该命令排入 DSH 对话，发送给 agy 的是对应原生斜杠命令，不拼接其他插件的注入文字。若历史需要重建，先发普通消息再运行命令。以上命令仅用于 agy 会话。
- 续聊只发送新增用户内容（也包括其他插件放入用户消息的上下文），不追加 DSH 系统提示，不提供 DSH 的工具。DSH 自己注入的内容（运行环境快照、工具和技能目录、工作区说明、模式提示，以及带 `<system-reminder>`、`<available_skills>` 等 DSH 框架标记的注入）一律不会发给 agy，重建历史时同样过滤；你自己输入的文字不受影响。工作区的 `AGENTS.md` 等指令由 agy 自己读取。匹配的会话在进程重启后会尝试 `session/resume`。**插件不会自动新建 agy 会话**（每个新会话要多花约 1.15 万 token 固定开销，还会丢掉 agy 自己的工具输出）：绑定的会话如果无法继续——上一轮中途崩溃、历史被回滚/分叉/压缩/编辑、工作目录或 agy 路径变了、agy 里找不到该会话——这条消息会报错“agy 会话链接已损坏”，输入框上方出现带「重建对话」按钮的提示（也可运行 `/agy-rebuild`）。点按钮确认后，重试或重新发送，才会新建一个 agy 会话并回放可见历史。停止或失败不算损坏，仍留在原会话。一个 DSH 会话第一次用 agy 时的首次绑定不算重建。
- 插件自己的设置与映射位于 `$DSH_HOME/dsh-agy-bridge/`（默认 `~/.dsh/dsh-agy-bridge/`）。映射记录会话 ID、最后输入/回复的文本和模式，不是完整聊天备份。agy 对话仍按 agy 的规则保存；卸载不删除这些数据。

## 限制与验证

- Gemini 和 Claude 模型可以发图片：DSH 里附的图片随新消息一起交给 agy（GPT-OSS 仍是纯文本；重建历史时旧图片只保留文字；带图片的消息不会“并入”，会改为排队）。不映射 DSH 的温度、输出上限和停止词。上下文窗口固定按 1,048,576 配置（插件内常量，不是从 agy 读取）。已有的 agy 对话可以用 `/agy-import`（不带参数列出当前项目下的 agy 对话，带 ID 前缀导入）整段导入为当前项目里的新会话；导入的会话绑定原来的 agy 对话，继续聊天时接着 agy 自己的上下文。导入的是 agy 回放出的文字、思考和工具行，不含工具的完整输出。
- 你手动停止或请求失败后，下一条消息仍发到同一个 agy 会话（agy 保留自己的工具输出和上下文），没有你点「重建对话」确认，绝不会新建会话。同一请求失败后重试，会把该请求再发一次到同一会话。如果 agy 把自身的错误当成回答吐出来（例如 `failed to construct executor: unknown model key …`，通常是 agy 侧模型目录或服务端临时出问题），插件会把这一轮判为失败并说明原因，而不是当作正常回答：重新发送会在同一会话重试，也可以换一个 agy 模型再试。已经发生的工具操作不能撤回，也可能再次发生。工具进度仅为只读提示，不是完整审计；DSH 的工具钩子不会拦截 agy 自带工具。
- DSH 的后台辅助调用（标题、压缩等）会被直接拒绝，不会为它们新建临时 agy 会话。唯一的例外是 `@yjh051108/dsh-advisor` 的按需顾问：它以 `<会话 ID>:advisor` 这个缓存键请求时，桥接按主会话的工作目录新建一次性会话，在 agy 提供 `plan` 模式时切到只读的 `plan`，不写入 `sessions.json`、不继承主会话记录、所有权限审批一律拒绝、不弹提问卡片、不向主会话写任务清单，结束后关闭。其他插件跟随当前模型自行发起、或带 `purpose` 的请求仍会被拒绝而不是消耗额度。
- 开发检查用 `npm run check` 和 `npm test`（Node.js 24）。`npm run smoke` 在隔离的临时目录使用真实已登录的 CLI 和 Flash Low，**会消耗少量真实额度**；必要时可用 `npm run smoke -- /path/to/agy` 指定可执行文件，或用 `AGY_TEST_PERMISSION=1` 额外验证权限请求。

参考：[会话建立](https://agentclientprotocol.com/protocol/v1/session-setup)、[工具权限](https://agentclientprotocol.com/protocol/v1/tool-calls#requesting-permission)、[取消](https://agentclientprotocol.com/protocol/v1/prompt-turn#cancellation)、[斜杠命令](https://agentclientprotocol.com/protocol/v1/slash-commands)。授权：[MIT](LICENSE)。
