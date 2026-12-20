# Herdr Agent Workspace

A compact desktop for inspecting agent work, speaking a draft and reviewing changes while the original terminals keep running.

![Review configuration](preview.png)

## What you see

**Every visible word must help the reader understand what happened, why it matters or what to do next.** State each fact once. Name each choice and put its consequence beside it. Keep the evidence one click away.

Start in Standalone with local CLI permissions. The **Agent sessions** option in Settings → Look switches new local launches to Workspace and shows the approval inbox, reviews and budget controls. Keep existing terminals running when the setting changes.

The 264 px sidebar holds spaces, agents, grouped permission requests and reviews. A 46 px tab strip sits over the workspace. Each agent has a compact chat header with its name and available usage data. A shell keeps its native header. The bottom action bar is 32 px high. The 300 px review panel shows progress. Files, changes and chat previews share a separate pane. Use the active theme for surfaces and text. Additions and confirmed findings are green. Deletions are red.

## How it behaves

With no active local tab, select the start page. Show Claude Code, Codex, Mistral Vibe and Terminal as four clickable rows with numbered keys. Leave the keys alone outside this page. Return to the same choices after the last tab closes.

The tab strip keeps Herdr's working, blocked, done and idle indicators. A status change triggers a transcript refresh. The plus menu starts agents or shells. Pane actions appear on hover. Keep slash commands in one searchable, scrollable menu. Rank by use, preserve the full descriptions on hover, and insert the selected command for editing. Keep queued messages visible above the composer with Send now and remove beside each one. While Claude works, let the user change model or effort. Keep both commands out of interactive prompts. Keep one switch in the bottom bar, labeled with the other view, Chat or Terminal. Ctrl+Alt+C switches the same session. Each tab remembers its view. A compact edit row opens a readable patch. Click a request's agent to focus the owner. Highlight that agent's requests when its pane gains focus. Group related requests, retain individual choices and keep merges separate. Open the exact listed push commits in VS Code without answering the request. Show both targets when one approval includes an existing PR edit. Require the full request for this approval. Distinguish direct commits from merged history and label the comparison with the last merged parent.

Use the same task name in Agents and the tab strip. Keep explicit names. Start review tabs with the PR number. Give each PR one row in Reviews. Prefill only plans. Start on your own PR opens the existing fix workflow in the terminal. A failed launch before a session exists opens its saved settings. Its title opens Overview. The chat icon and Open Claude Code focus the original terminal or resume that session in a new terminal tab. If another app owns the session, show the reason inline. Preparing a post still opens the editable chat composer. Keep review chats out of Agents when the sidebar has room for Reviews. The Reviews heading opens history with Ctrl+Alt+H. Keep historical decisions separate from pending approvals.

Keep one clickable workflow above the review. Show recorded stages and, for an active run, label future assignments from the plan. Assume the reader is new to the PR. Open Overview with the saved explanation of what changes and why it matters. Keep the decision or draft verdict, the findings to check, gaps in recorded evidence and usage in view. Keep verdict and severity distinct. Show the original draft in Files. In Timeline, show per-agent measurements and links to settings. Omit empty columns, keep measured zeros and exclude reused calls from totals. Preserve the difference between missing evidence and evidence against a claim.

Coverage opens on outstanding checks. Count each final property once across locations and keep its original finder notes. Show the affected function and its changed lines, the reason a check is open and what would resolve it. Separate a cited test from a verified obligation. Keep changed functions without linked rules visible under Unmapped functions. Never infer execution from a source location.

Open New review with Ctrl+Alt+R. Show the current plan, model and effort controls, review defaults and budget threshold. Enable the third finder only after the second. Preserve the user's workspace model file. Show all recorded findings and their evidence.

## Built from

Start with the shipped Sheet layout. Place a sidebar column next to the work column. Put the native terminal block in the conversation stack and build chat columns from the active tab's panes. Keep the right panel hidden until needed. Use `sheet-side`, `sheet-pane`, `files` and `changes` from Herdr. Add `workspace-tabs`, `workspace-menu`, `workspace-plus`, `chat`, `chat-file` and `chat-preview`. Use Herdr's `spaces`, `panes`, `shared`, `layout`, `exec`, `run` and `openOverlay` APIs. Route splits through `pane.split` and closing through `pane.close`. Keep host integration in local command adapters. See [INSTALL.md](INSTALL.md).

## Watch out

Never ship a saved tab ID or live pane tree. Keep broker decisions outside the chat transcript. Do not synthesize missing line numbers, costs or stage models. Preserve a native terminal for sign-in and trust prompts. A narrow pane needs room for its edit counts and chevron.

## Native layout and refresh

Herdr owns tabs, terminals, focus, splits and zoom. A chat uses the same running terminal. Herdr 0.1.21 exposes a pane header and a separate mod pane. The presentation adapter uses a stack so chat can fill the terminal's slot. Native pane order wins. On tab changes select an existing stack child. Rebuild only when the pane arrangement or agent type changes.

Observe the active tab and chat requests from Herdr's live state. Keep delivery of queued messages and broker approvals independent of visibility. Share active review references through the sidebar. Suspend the progress panel under an open review. Watch the selected round and its overview, with a bounded refresh interval for missed changes and linked worktrees. Keep drafts in the open view. Direct reads of one round do not need a scan of other projects.

## Done when

Run `python3 -IB tests/check.py`. Verify a mixed split, switching tabs, opening an edit preview at two widths, and navigating between an approval and its chat. Preview a plan, check the third finder appears exactly once per eligible bundle and confirm that the second judge setting stays independent.
