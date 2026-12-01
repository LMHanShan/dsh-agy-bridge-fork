# dsh-agy-bridge

[中文](README.md) | English

**This is an interface bridge, not a reverse proxy.** It gives the signed-in official Google Antigravity CLI (`agy`) on your machine a conversation interface in DeepSeek Harness (DSH), talking to `agy acp` locally over the public [Agent Client Protocol (ACP)](https://agentclientprotocol.com/). The bridge does not read, export, or forward agy login credentials, open a separate HTTP or OpenAI-compatible port, or expose agy as a service to other programs or the network.

Model usage and quota belong to your own agy account. agy manages its tools, workspace trust, and native permissions; DSH provides the interface, conversation management, and an approval surface. **This is an unofficial project and is not affiliated with Google.** Antigravity, Gemini, and other trademarks belong to their respective owners. Please follow Antigravity's terms of service.

## Install

1. Install the official Antigravity CLI and run `agy --version`. If necessary, run `agy` or `agy acp --login` to sign in directly through the CLI.
2. Download or clone this repository. In DSH, open **Plugins → Add plugin**, select the local `dsh-agy-bridge` directory, and follow the refresh or restart prompt. No build or install scripts are needed.
3. Start a conversation, preferably in an empty test workspace. Select **Google Antigravity CLI → agy-Gemini 3.8 Flash**, set the thinking level to **Low**, and ask for only `OK`, without tools.

## Use

### Models, quota, and display settings

- The DSH model picker lists model families and their available thinking levels. The default is `High`, or the highest regular level if `High` is unavailable (`Medium`, then `Low`); `XHigh` is used when it is the only level. Models with zero or one fixed level have no extra control. Sessions using old IDs such as `gemini-3.8-flash-low` keep their original level.
- In **Settings → Antigravity CLI**, version, quota, and models refresh independently. The settings and last successful readings can be shown before a refresh completes. Sign-in status is based on the result of `/usage`.
- **Model visibility** defaults to all models shown. You can hide a family without changing an existing session. Keep at least one visible; **Select all (reset)** followed by Save restores the full list.
- Models appear in the picker as `agy-` plus the original name (for example `agy-Gemini 4 Neon`); internal model IDs are unchanged.
- agy's thoughts, tool calls, and answer stream as separate blocks in order. Each tool takes one line: file reads, writes, and edits show as clickable absolute-path links, commands show the command line (first line only), and agy's task list (`update_steps`) syncs to DSH's task bar, and its tool line shows one progress summary (a checklist only if syncing fails); only failures, cancellations, or a non-zero exit code get an extra note. `file://` links and paths with spaces in agy's answers are rewritten so DSH can open them.
- The bundle adds an **Antigravity CLI** agent mode with no DSH prompt, tools, or instruction files. Global plugins such as hooks still apply; pick it manually when using an agy model.
- With an agy model or the Antigravity CLI mode, a quota strip above the composer shows the remaining 5-hour and weekly quota (Gemini and Claude/GPT, with reset time on hover). It refreshes after each reply and has a manual refresh button.
- Input, cache, output, and thought tokens come from agy's usage report, and context usage from agy's `usage_update`. In tool turns agy sums every step, so input and cache are scaled to the real context size to keep the context ring in line with the CLI; output tokens are never scaled.
- agy questions (`ask_question`) appear on DSH's built-in question card, with single choice, multiple choice, and free text; skipping tells agy the user skipped. No card is shown in subagent sessions or auxiliary calls. Needs agy 1.5.8 or later.
- An **Interject** dropdown sits left of the composer (agy sessions only, remembered per session and reset to Queue after DSH restarts). When you send a message while agy is answering: **Queue** sends it after the turn ends; **Steer** sends it into the running turn as a second prompt (agy 1.5.0+), without cancelling or killing the running tool, and agy handles it after its current tool; while agy waits for an approval it falls back to queueing; **Cancel** cancels the turn right away and sends it, interrupting a running tool without rolling back finished changes.
- **Show agy tool activity in chat** is on by default. Turning it off hides progress lines (the task list still syncs to the task bar), but not permission questions or notices. Leave **agy executable path** blank to try `~/.local/bin/agy` first, then `PATH`. If supplying a path, use a trusted local executable. Changing it stops the old ACP process and starts a new one on demand.

### Permissions and workspaces

- agy permission requests normally use native DSH approval. Standard allow-once/deny uses the approval card. Extra choices such as “always allow” are presented as offered and are remembered by agy. No approval is granted when a request times out (two minutes), the UI is unavailable, or the call is non-interactive. Cancelling the conversation withdraws pending requests.
- Under **Full access** in the DSH composer, the bridge chooses ACP's **allow once** when offered. It notes the decision even if tool progress is hidden. DSH's experimental **Auto review** only reviews DSH tools; agy requests under that preset still use ordinary approval. **The DSH sandbox does not confine the separate agy process.**
- New ACP sessions use agy's default mode. Use the composer’s **agy mode** control or `/agy-mode <default|accept-edits|auto|plan>` to switch; without an argument it shows the current mode. Explicit choices survive reconnects and replay. `accept-edits` and `auto` may let agy act without prompting; only permission requests sent by agy pass through the bridge.
- ACP uses the DSH session's working directory. The bridge does not edit `trustedWorkspaces`; check trust in the CLI from that same directory if needed. Starting a session does not mean that the directory or its tools are trusted.

### Commands and history

- `/usage` or `/quota` checks quota without calling a model. The command uses the DSH host's timezone; the settings page uses the browser's local time.
- `/agy` lists the commands agy advertises. `/agy <command> [args]` queues the native slash command in the DSH conversation without appending other plugins' context. If the ACP session needs historical context, send a normal message before retrying the command. These commands are for agy sessions only.
- Normal turns send only new user content, including any plugin context already in user messages. No DSH system prompt or DSH tool definitions are passed to agy. Nothing DSH injects for its own models (runtime snapshots, tool and skill catalogs, workspace instructions, mode notices, or any injection carrying DSH framing such as `<system-reminder>` or `<available_skills>`) is ever sent to agy, including when history is rebuilt; text you type yourself is never filtered. agy reads workspace instructions such as `AGENTS.md` itself. A fork, rollback, compaction, or model switch can cause the bridge to start a fresh ACP session and carry over visible conversation text; matching sessions attempt `session/resume` after restart.
- Settings and mappings are stored in `$DSH_HOME/dsh-agy-bridge/` (`~/.dsh/dsh-agy-bridge/` by default). Mappings include session IDs, tail input/reply text, and modes, not complete chat backups. CLI conversations are still stored according to agy's own rules. Uninstalling the bridge does not delete this data.

## Limits and verification

- Gemini and Claude models accept images: images attached in DSH go to agy with the new message (GPT-OSS stays text-only; when history is rebuilt, older images are kept as text only; a message with an image is queued instead of steered). The bridge does not map DSH temperature, output limits, or stop sequences. The context window is fixed at 1,048,576 in the bridge; it is not read from agy. An existing agy conversation can be brought in with `/agy-import` (no argument lists the agy conversations of the current project; an ID prefix imports one) as a new session in the current project; the imported session stays bound to that agy conversation, so it continues with agy's own context. What is imported is the text, thoughts and tool lines agy replays, not the tools' full output.
- After you stop a turn or a request fails, the next message still goes to the same agy session (agy keeps its own tool output and context); a new session with replayed visible text is created only after a mid-turn crash of DSH, a rewritten history (fork, rollback, compaction), or a changed directory. Retrying the same failed request sends it once more into that session. Completed tool actions cannot be undone and can occur again. Read-only progress lines are not a complete log; DSH tool hooks do not intercept agy tools.
- Auxiliary calls such as titles and compaction open separate temporary ACP sessions; explicit task instructions go into those calls as user text, not into the main conversation. Extra calls from plugins that follow the current model use your agy quota.
- Run `npm run check` and `npm test` with Node.js 24. `npm run smoke` uses the real signed-in CLI and Flash Low in an isolated temporary directory, **consuming a small amount of real quota**. Pass `npm run smoke -- /path/to/agy` for a custom executable or set `AGY_TEST_PERMISSION=1` to include the optional permission probe.

ACP references: [session setup](https://agentclientprotocol.com/protocol/v1/session-setup), [tool permissions](https://agentclientprotocol.com/protocol/v1/tool-calls#requesting-permission), [cancellation](https://agentclientprotocol.com/protocol/v1/prompt-turn#cancellation), and [slash commands](https://agentclientprotocol.com/protocol/v1/slash-commands). License: [MIT](LICENSE).
