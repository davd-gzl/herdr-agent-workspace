# Install on Linux

These instructions use Herdr's default config directory. **Standalone** launches local CLIs with their normal permissions. **Workspace** adds the broker and reviews in step 3.

## 1. Check dependencies

Start Herdr once so it installs its built-in mods. Verify that `~/.local/bin/herdr-app --version`, `hc --help` and `python3 --version` work. Install and sign in to any of `claude`, `codex` and `vibe` you plan to use. Herdr needs to find them on its path.

**Upgrading a managed install?** Keep your existing layout file to retain broker routing. If you replace it with the new layout, select **Workspace** before launching another agent. A new layout defaults to direct access.

## 2. Copy the files

For a fresh install, run this from the repository root. It checks for name collisions before copying. If a name is taken, inspect the differences and back up the existing installation first. Keep Herdr's generated files and live state out of the checkout.

```bash
(
  set -eu
  app="$HOME/.config/herdr-app"
  host="$HOME/.local/share/agent-workspace"
  bin="$HOME/.local/bin"
  layout=agent-workspace-plus.json
  test -d "$app/mods/sheet-pane"
  test -d "$app/mods/sheet-side"
  for target in "$app/layouts/$layout" "$app/mods"/{chat,chat-file,chat-preview,workspace-plus,workspace-menu,workspace-tabs} "$bin"/{ws-dictate,ws-usage}; do
    if test -e "$target" || test -L "$target"; then echo "Already exists: $target"; exit 1; fi
  done
  for file in adapters/*; do
    target="$host/${file##*/}"
    if test -e "$target" || test -L "$target"; then echo "Already exists: $target"; exit 1; fi
  done
  mkdir -p "$bin" "$host"
  cp -R adapters/. "$host/"
  cp -R mods/. "$app/mods/"
  cp "layouts/$layout" "$app/layouts/"
  for tool in ws-dictate ws-usage; do
    ln -s "$host/$tool" "$bin/$tool"
  done
)
```

Merge the single layout section from `keys.json` into the existing `~/.config/herdr-app/keys.json`. Preserve other sections and shortcuts. Select **Herdr Agent Workspace** in Herdr's layout picker. To go back, switch to the previous layout.

That completes Standalone setup. The directory `~/.local/share/agent-workspace` contains the bundled adapters, including the local transcript reader. It works without a workspace checkout. Start a chat, split it beside a terminal and switch views with **Ctrl + Alt + C**.

## 3. Enable Workspace (optional)

Check the [workspace requirements](README.md#what-you-need). The launcher looks for an asynchronous broker at `~/Projects/agent-os` or `~/.local/share/agent-workspace/session-broker`. The broker needs working publishing wrappers. Reviews use the reader and model resolver from `~/Projects/agent-workspace`. Keep the host callback and its Python imports outside directories writable by sandboxed agents.

Link the extra commands once, after step 2.

```bash
(
  set -eu
  bin="$HOME/.local/bin"
  host="$HOME/.local/share/agent-workspace"
  for target in "$bin"/{ws-reviews,ws-budget,ws-session,herdr-ask}; do
    if test -e "$target" || test -L "$target"; then echo "Already exists: $target"; exit 1; fi
  done
  "$HOME/.config/herdr-app/mods/workspace-plus/bin/install"
  for tool in ws-reviews ws-budget; do
    ln -s "$host/$tool" "$bin/$tool"
  done
)
```

In **Settings → Look**, open **Herdr Agent Workspace** and choose **Agent sessions → Workspace**. The start page should say **Workspace broker**. New local Claude Code, Codex and Vibe sessions use the broker. If it is missing, startup fails. Changing modes leaves existing processes alone. Finish pending approvals before switching to Standalone because that hides the inbox.

- `~/.local/bin/ws-session list` reports live sessions and pending broker requests. The callback is `~/.local/bin/herdr-ask`. A click answers one pending request. The external broker controls the timeout and the actual operation.
- `~/.local/bin/ws-reviews config` resolves the workspace's model list. The third finder extension applies to an isolated copy of the runner. If the patch no longer matches, leave the third finder off until the extension is updated.
- For Vibe, the launcher expects `~/.local/bin/vibe` to resolve to a Python environment with a linked interpreter. It uses the desktop provider login, a one-use local socket and selected account, trust and preference files. Sessions using this integration receive access to the configured Vibe account.
- Session data lives under `~/.local/state/agent-workspace`. Do not copy it into the repo. The approval inbox uses `/run/user/<uid>/ws-approvals`.

Open the local workspace and preview a review plan. Verify the repository and branch in the inbox before allowing any real publish.

### Review coverage

Copy the frontend and the matching adapters together. Coverage reads the round’s saved reports and local Git objects at the reviewed commit. Python uses the standard library. For Go function names, install Go. The adapter runs the bundled parser offline against source text, without building the project. If the parser or revision is unavailable, the file and its recorded evidence remain accessible.

The bars show recorded properties. A source note or a cited test does not verify an entire rule. A verified result requires an exact obligation, matching commit, full scope, command, tool version, assumptions and a passing result. An open check takes precedence. A failing check is shown as contradicted. The adapter only reads these records.

Line measurements are optional. A round can supply a local `coverage.json` containing `head` (the exact commit) and `files` keyed by repository-relative path. Only changed lines listed in exactly one of `executed_lines` or `missing_lines` count toward measured reach. An absent report leaves reach unmeasured.

### Named review profiles

In **New review**, choose the models, effort, coverage and estimate, then select **+ Profile**. Enter a unique name and choose **Save profile**. The profile is available in this workspace on both tabs. **This review** accepts a PR link, `owner/repo#123` or a batch request. **Defaults → Save defaults** changes what future reviews start with. The target, commit pins and file paths stay with the current review.

Profiles live under `$XDG_CONFIG_HOME/agent-workspace/reviews` (usually `~/.config/agent-workspace/reviews`). They reuse the workspace's model catalog and leave `models.json` unchanged. Other clients can read `savedProfiles` from `ws-reviews config` or get the options for one saved profile by name. To validate a profile called `Full pass` without starting a review, run

```bash
options=$(ws-reviews profile 'Full pass') && ws-reviews preview "$options"
```

The saved name identifies a set of launcher options. The runner's `--profile` flag still expects a model profile from its own catalog.

The Mistral, DeepSeek and Z.ai marks come from [Lobe Icons](https://github.com/lobehub/lobe-icons) under the [MIT license](mods/workspace-plus/brands/LICENSE).

## 4. Dictation in either mode (optional)

Put the virtual environment at `~/.local/share/agent-workspace/voice/env` and the weights at `~/.local/share/agent-workspace/voice/ggml-base.bin`. Dictation inserts draft text. Review it before sending.
