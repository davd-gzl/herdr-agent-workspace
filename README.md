# Herdr Agent Workspace

A Linux desktop layout for working with Claude Code, Codex and Mistral Vibe in [Herdr](https://herdr.dev). Keep a shell beside an agent, switch between chat and terminal, and handle pending publish requests from one inbox.

![New review with three sample finder models](preview.png)

## Daily use

When no tab is open, click a row or press a number to start in `~/Projects/agent-workspace`. Use **1** for Claude Code, **2** for Codex, **3** for Mistral Vibe or **4** for a terminal. Number keys return to the app as soon as you leave this screen.

- Open **+** for an agent, terminal or one-off task with a budget. Hover over a pane header to split right, split below or close it.
- Click an agent name in the inbox to focus its chat. Review the destination, select the requests you want and allow or deny them. Merges stay separate.
- Start a review with one pull request, a list or a description. For a batch, check the proposed targets in chat before starting.
- Set models and effort for **This review** or save **Defaults**. Enabling a second finder reveals an optional third. It reads both angles once per bundle and has no judging role.
- Send `/ws:review owner/repo#283` in a local chat or use **New review**. The right panel follows the matching round once the runner writes its log. Select a run for batch requests. **Workflow** and **Findings** appear in the bottom bar only for a chat with a matching active review when the panel is closed. **Ctrl Alt W** toggles the panel. Closing it leaves the review running.
- Click a stage to open its plan, filtered timeline or draft. Click a judge to see its scope, timing, activity, reported usage and linked verdicts. Related candidates show the recorded checks and evidence separately from attributed verdicts. Active rounds refresh once a second while open. **Done / total** shows progress per judge. For example, **2/6 reported** with **Now #5 · client.ts:74** means the judge reported two completions and is checking candidate 5. Click for its full path and completed IDs. A dash means the runner has no recorded count. File matches do not count as verdicts. Select **Show on right** in a review to follow it beside chat, then **Timeline** for the full table. Counts cover logged jobs only.
- **New review** asks Claude to use an isolated local runner. From a writable workspace terminal, `ws-reviews run owner/repo#283` starts the same runner directly with the usual review arguments and approval gates. It stops at the report. A judge writes a small scratch checkpoint on each candidate change. This can add tool calls and tokens. The runner logs the assigned count, completed IDs and current location. Final counts use returned verdicts. Reporting is best effort. Existing runs, source-only reviews and runs using the original runner only show available batch sizes and recorded verdicts.
- Open a past review to inspect findings, evidence and stage models. Reopen its originating chat when the transcript is available.

| Ctrl + Alt + | Action |
| --- | --- |
| R / M | New review / configure a review |
| H / W | History / review progress |
| F / J | Findings / read in order |
| B / T | Bounds / workflow |
| P | Permissions |
| C / S | Chat or terminal / pane controls |
| D | Budgeted task |

## What you need

This is an integration for an existing workspace. It includes the frontend and the local adapters. It does **not** include a workspace checkout, a session broker, model accounts, speech weights or any review history.

| Component | Dependency |
| --- | --- |
| Desktop | Herdr App 0.1.21 with the shipped Sheet mods, `hc` and `~/.local/bin/herdr-app` |
| Local commands | Linux, Python 3, Node.js 24, Git and GNU patch |
| Agent sessions | An asynchronous `agent-os session` broker with `libexec/inside/ws-status`, its publishing wrappers, and the CLIs you use |
| Reviews | A trusted `~/Projects/agent-workspace` with the `/ws:review` command, `models.json`, `workspace.json`, `skills/scripts` and `tools/paseo-plugin/server/rounds.ts` |
| Dictation | PipeWire's `pw-record`, a Python environment with NumPy and pywhispercpp, and the Whisper base model |

The **+** menu uses the broker for supported local agents. Configure it before launching agents here. An unavailable broker can prevent those sessions from opening. Existing native terminals do not acquire broker permissions by switching views.

The dashboard reads the workspace runner’s locks and logs. The bundled sandbox mounts the workspace read-only. Starting a chat alone cannot create review artifacts there. Stage details require a runner that can write to the monitored workspace.

## Try it

Run the offline tests in the checkout. With Herdr installed this also runs its native mod checks.

```sh
python3 -IB tests/check.py
```

For a fresh setup, follow [the installation steps](INSTALL.md). The mod names overlap with Chat Plus. Keep a backup if you already use that layout.

## Costs and data

The default review threshold is a **$50 estimate**. A lower preset requests a plan first. An unavailable estimate calls for confirmation. This does not cap the total cost across agents. The separate one-off task action passes a dollar limit to the supported Claude or Vibe CLI.

The mods run local programs and read session transcripts, usage and review files. Agent CLIs can contact their providers. Read [the integration notes](INSTALL.md) before enabling the launcher or voice input.

## Credits

Based on [Herdr Chat Plus](https://github.com/AIPIXZ/herdr-chat-plus/tree/d10762e13f2d811af604e1d3e69ad035eaa22c1c) and [Herdr Chat](https://github.com/naruse/herdr-chat). Their MIT notice is in [mods/chat/LICENSE](mods/chat/LICENSE). The menu, tab strip and layout adapt Herdr App's original files, with changes to agent routing, task names and pane composition. See [LICENSE.herdr](LICENSE.herdr). The review extension adapts the [skills](https://github.com/davd-gzl/skills) runner under [its MIT license](adapters/LICENSE.skills).
