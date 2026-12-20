# Herdr Agent Workspace

A compact desktop for inspecting agent work, speaking a draft and reviewing changes while the original terminals keep running.

![Review configuration](preview.png)

## What you see

**Every visible word must help the reader understand what happened, why it matters or what to do next.** State each fact once. Name each choice and put its consequence beside it. Keep the evidence one click away.

Start in Standalone with local CLI permissions. The **Agent sessions** option in Settings → Look switches new local launches to Workspace and shows the approval inbox, reviews and budget controls. Keep existing terminals running when the setting changes.

The 264 px sidebar holds spaces, agents, grouped permission requests and reviews. A 46 px tab strip sits over the workspace. Each agent has a compact chat header with its name and available usage data. A shell keeps its native header. The bottom action bar is 32 px high. The 300 px review panel shows progress. Files, changes and chat previews share a separate pane. Use the active theme for surfaces and text. Additions and confirmed findings are green. Deletions are red.

## How it behaves

With no active local tab, select the start page. Show Claude Code, Codex, Mistral Vibe and Terminal as four clickable rows with numbered keys. Leave the keys alone outside this page. Return to the same choices after the last tab closes.

The tab strip keeps Herdr's working, blocked, done and idle indicators. A status change triggers a transcript refresh. The plus menu starts agents or shells. Pane actions appear on hover. Chat and CLI share a terminal, and the view choice belongs to the tab. A compact edit row opens a readable patch. Click a request's agent to focus the owner. Highlight that agent's requests when its pane gains focus. Group related requests, retain individual choices and keep merges separate.

Use the same task name in Agents and the tab strip. Keep explicit names. Start review tabs with the PR number. Give each PR one row in Reviews. Its title opens Overview, and its chat icon opens the conversation. Keep review chats out of Agents when the sidebar has room for Reviews. The Reviews heading opens history with Ctrl+Alt+H. Keep historical decisions separate from pending approvals.

Keep one clickable workflow above the review. Show recorded stages and, for an active run, label future assignments from the plan. Assume the reader is new to the PR. Open Overview with the saved explanation of what changes and why it matters. Keep the decision or draft verdict, the findings to check, gaps in recorded evidence and usage in view. Keep verdict and severity distinct. Show the original draft in Files. In Timeline, show per-agent measurements and links to settings. Omit empty columns, keep measured zeros and exclude reused calls from totals. Preserve the difference between missing evidence and evidence against a claim.

Coverage opens on outstanding checks. Count each final property once across locations and keep its original finder notes. Show the affected function and its changed lines, the reason a check is open and what would resolve it. Separate a cited test from a verified obligation. Keep changed functions without linked rules visible under Unmapped functions. Never infer execution from a source location.

Open New review with Ctrl+Alt+R. Show the current plan, model and effort controls, review defaults and budget threshold. Enable the third finder only after the second. Preserve the user's workspace model file. Show all recorded findings and their evidence.

## Built from

Start with the shipped Sheet layout. Place a sidebar column next to the work column. Put the native terminal block in the conversation stack and build chat columns from the active tab's panes. Keep the right panel hidden until needed. Use `sheet-side`, `sheet-pane`, `files` and `changes` from Herdr. Add `workspace-tabs`, `workspace-menu`, `workspace-plus`, `chat`, `chat-file` and `chat-preview`. Use Herdr's `spaces`, `panes`, `shared`, `layout`, `exec`, `run` and `openOverlay` APIs. Route splits through `pane.split` and closing through `pane.close`. Keep host integration in local command adapters. See [INSTALL.md](INSTALL.md).

## Watch out

Never ship a saved tab ID or live pane tree. Keep broker decisions outside the chat transcript. Do not synthesize missing line numbers, costs or stage models. Preserve a native terminal for sign-in and trust prompts. A narrow pane needs room for its edit counts and chevron.

## Done when

Run `python3 -IB tests/check.py`. Verify a mixed split, switching tabs, opening an edit preview at two widths, and navigating between an approval and its chat. Preview a plan, check the third finder appears exactly once per eligible bundle and confirm that the second judge setting stays independent.
