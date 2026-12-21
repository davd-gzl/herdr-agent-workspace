# Herdr Agent Workspace

A [Herdr](https://herdr.dev) layout for Linux. Keep a terminal beside a chat,
follow a code review and handle publish requests from one inbox.

**Standalone is the default.** Open Claude Code, Codex or Mistral Vibe in
your own project with the CLI you already use. Each CLI keeps its own login
and permissions. You can use chat, terminals, splits, Files and Changes
without a broker or an `agent-workspace` checkout.

**Workspace** adds broker approvals, budgeted tasks and live reviews.
[Enable it in Herdr](INSTALL.md#3-enable-workspace-optional) once you have
the external services.

![Review timeline with two active judges, their current files and candidate counts](media/timeline.png)
> Herdr’s **Timeline** with sample review data. The first judge has checked
> two of six candidates and is working on candidate 5 in `keyboard.ts`.

## Try it without agent-workspace

Start Herdr once. Install and sign in to the CLIs you want to use.
With Git, Python 3, Node.js 24 and `herdr-app` on your path, run the
[offline checks](tests/check.py) in a desktop terminal.

```sh
git clone https://github.com/davd-gzl/herdr-agent-workspace.git
cd herdr-agent-workspace
python3 -IB tests/check.py
```

Back up any existing Chat Plus mods. Follow [step 2 of the install guide](INSTALL.md#2-copy-the-files)
to copy the files, merge the shortcuts and select **Herdr Agent Workspace**.
With no space open, pick an agent or a terminal to start in your home folder.

![Standalone start screen with shortcuts for Claude Code, Codex, Mistral Vibe and Terminal](media/start.png)

To start in a project instead, run this from that folder with Herdr open.

```sh
herdr-app do space.new --name Demo --folder "$PWD" --tab Checks
```

Use **+** to start an installed agent in that space. Open **Files** to
browse the folder. Hover over the terminal header to split the pane.

<details>
<summary>See a fresh install in Herdr</summary>

![Herdr terminal showing six native mod checks above the Files panel](media/terminal.png)
> Herdr 0.1.21 running `python3 -IB tests/check.py` in the public checkout,
> with no agent workspace or model accounts.

</details>

## Daily use

### Sessions

On the start screen, press **1** for Claude Code, **2** for Codex, **3** for
Mistral Vibe or **4** for a terminal. In an open space, use **+**.
Hover over a pane header to split right, split below or close the pane.
Switch between chat and terminal with **Ctrl + Alt + C**.

### Workspace permissions and reviews

In **Settings → Look**, open the layout’s card and set **Agent sessions**
to **Workspace**. This changes future local launches. Existing terminals keep
their permissions. If the broker fails, a managed launch stops.

Open **Permissions** with **Ctrl + Alt + P**. Click an agent’s name to
return to its chat. Check the repository, branch and outgoing changes.
Select one or more requests to allow or deny. Decide each merge separately.

![Permissions grouped by repository with a public push selected and a separate merge](media/permissions.png)
> Herdr’s **Permissions** inbox with five sample requests sent through
> `herdr-ask`. The preview shows the branch and changed files before approval.

### Configure a review

Open **New review** or send `/ws:review owner/repo#283` in a workspace chat.
For a list or description, confirm the proposed pull requests in chat.
Choose models and effort for **This review** or save **Defaults**.
With an up-to-date Skills runner, **Full** adds craft, claims and page checks
to the existing finders. **A** checks changed code, **B** follows effects
outside the diff and **A+B** does both. **Findings** credits the reporters,
including joint reports. **Files** keeps the original alongside formatted findings.

**Timeline** marks estimated costs with ≈. When Vibe reports no charge,
the reader uses the matching session’s token export and workspace rates,
falling back to [Mistral list prices](https://docs.mistral.ai/inference/pricing)
for known models. Cached input is counted once.

A second finder unlocks a third. The third reads both angles once per bundle
and never judges findings.

A pull request you opened takes fix mode instead: the chat runs the
workspace’s own-PR loop on the branch’s worktree. Someone else’s pull request
is reviewed in a box under `.worktrees/box/`, which holds a clone the host
fetched. When the chat exits or its pane closes, the host commits the round
folder without pushing it, then deletes the box unless another chat on that
pull request is still open.

![New review with three sample finder models](preview.png)
> Herdr’s **New review** editor with a sample profile. **Full** coverage
> includes **Docs & Pages**.

### Follow a review

Select **Show on right** or press **Ctrl + Alt + W**. Pick a run for a batch.
The panel follows the matching log and refreshes every second during a run.
Closing the panel leaves the review running. **Workflow** and **Findings**
appear in the bottom bar when the panel is closed and the chat matches an
active review.

The graph stays above the review as you scroll. A green check marks a
finished stage. Running jobs appear first within their stage. Click a stage
to inspect its jobs or draft. **Overview** identifies a review or fix, the
launch model when recorded, and any findings linked to local fixes.

Open **Timeline** to compare input and output tokens, cost and elapsed time
by agent. Click a column heading to sort. Expand a job for exact usage and
cache counts. A dash means the runner recorded no value. **Judged** shows
reported progress against the assigned count when available.

Open **Findings** for evidence. Click **Reviews** in the sidebar to search
history. Expand the **Rounds** count to see earlier runs for that target.
**Open Claude Code** focuses the running chat or resumes it in Herdr.
To continue in Claude Desktop, exit the chat first, then Shift-click the
same button. Desktop uses its own permissions. The apps take turns with
the same session ID and share only that transcript through a hard link.
Both locations must be on the same filesystem. Separate histories are
never overwritten or merged.

![Confirmed calendar finding with the finder, judge and three test outcomes](media/finding.png)
> Herdr’s **Findings** view with sample evidence. The test expected February
> 28, observed March 3 and returned February 28 after the fix.

<details>
<summary>Runner commands and progress reporting</summary>

For a single PR on a runner with **Prefill**, **Start review** runs the workspace
review command in the background. **Prefill** runs just the planner and
projection. Open **Reviews** to edit settings and start on the planned
revision. A moved revision needs a new plan. The runner keeps its sandbox,
design and budget checks. The command cannot approve an exception or publish.
Jobs and their logs stay under the local state directory for this workspace.
The estimate reflects the original plan. After edits the runner prices the
new configuration before dispatch.

Batches, source-only reviews and older runners keep the managed Claude
launch. Chats continue through the session broker. From a writable
workspace terminal, `ws-reviews run owner/repo#283` starts the runner directly
with its usual arguments and approval checks. It stops at the report.

A judge can report each candidate change. These updates cost tool calls and
tokens. The log records the assigned count, completed IDs and current location.
Final counts use returned verdicts. Older runs, source-only reviews and runs
using the original runner may show only batch sizes and recorded verdicts.

</details>

### Keyboard shortcuts

**C** and **S** work in both modes. The other shortcuts require Workspace.

| Ctrl + Alt + | Action |
| --- | --- |
| R / M | New review / configure a review |
| H / W | Reviews / review progress |
| F / J | Findings / read in order |
| B / T | Bounds / timeline |
| P | Permissions |
| C / S | Chat or terminal / pane controls |
| D | Budgeted task |

## What you need

Install the [desktop files](INSTALL.md) first. The broker, review workspace,
model accounts, speech weights and review history are separate.

| Component | Dependency |
| --- | --- |
| Desktop | Herdr App 0.1.21 with the shipped Sheet mods, `hc` and `~/.local/bin/herdr-app` |
| Standalone | Linux, Python 3 and a signed-in `claude`, `codex` or `vibe` on Herdr’s path |
| Offline checks | Git, Python 3 and Node.js 24 |
| Workspace broker | An asynchronous `agent-os session` broker with `libexec/inside/ws-status` and its publishing wrappers |
| Workspace reviews | Git, a signed-in `gh`, Node.js 24, GNU patch and a trusted `~/Projects/agent-workspace` with the `/ws:review` command, `models.json`, `workspace.json`, `skills/scripts` and a local review reader |
| Dictation | PipeWire's `pw-record`, a Python environment with NumPy and pywhispercpp, and the Whisper base model |

The [review adapter](adapters/ws-reviews) looks for `review-reader/rounds.ts`
alongside the adapter, then in `~/.local/share/agent-workspace`. Older
workspaces can supply `tools/paseo-plugin/server/rounds.ts` instead. The dashboard reads the
runner’s locks and logs. Managed sessions mount the workspace read-only. Inside
it, a review chat writes only its round folder, plus its box for someone
else’s pull request, or the shared Go caches in fix mode.

## Costs and data

The default review threshold is a **$50 estimate**. A lower preset requests
a plan first. An unavailable estimate calls for confirmation. The threshold
does not cap total spending. For a single Claude or Vibe task, **+** →
**Run with budget** passes a [dollar limit](adapters/ws-budget#L12-L13)
to the CLI in the local workspace.

The mods run local programs and read session transcripts, usage and review
files. Agent CLIs can contact their providers. Read the
[integration notes](INSTALL.md#3-enable-workspace-optional) before enabling the
launcher or voice input.

## Credits

Based on [Herdr Chat Plus](https://github.com/AIPIXZ/herdr-chat-plus/tree/d10762e13f2d811af604e1d3e69ad035eaa22c1c) and [Herdr Chat](https://github.com/naruse/herdr-chat). Their MIT notice is in [mods/chat/LICENSE](mods/chat/LICENSE). The menu, tab strip and layout adapt Herdr App's original files, with changes to agent routing, task names and pane composition. See [LICENSE.herdr](LICENSE.herdr). The review extension adapts the [skills](https://github.com/davd-gzl/skills) runner under [its MIT license](adapters/LICENSE.skills).
