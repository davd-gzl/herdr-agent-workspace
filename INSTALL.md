# Install on Linux

These instructions use Herdr's default config directory. Use a trusted copy. Keep the host callback and its Python imports outside directories writable by sandboxed agents.

## 1. Check dependencies

Start Herdr once so it installs its built-in mods. Verify that `herdr-app --version` and `hc --help` work. Review [the required services](README.md#what-you-need).

The session launcher looks for an asynchronous broker at `~/Projects/agent-os` or `~/.local/share/agent-workspace/session-broker`. The broker needs its own working publishing wrappers. The review adapter imports the workspace's existing reader and model resolver. Only point these paths at trusted code.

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
  for target in "$app/layouts/$layout" "$app/mods"/{chat,chat-file,chat-preview,workspace-plus,workspace-menu,workspace-tabs} "$bin"/{ws-reviews,ws-dictate,ws-usage,ws-budget,ws-session,herdr-ask}; do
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
  for tool in ws-reviews ws-dictate ws-usage ws-budget; do
    ln -s "$host/$tool" "$bin/$tool"
  done
  "$app/mods/workspace-plus/bin/install"
)
```

Merge the single layout section from `keys.json` into the existing `~/.config/herdr-app/keys.json`. Preserve other sections and shortcuts. Select **Herdr Agent Workspace** in Herdr's layout picker. To go back, switch to the previous layout.

## 3. Verify the connections

- `~/.local/bin/ws-session list` reports live sessions and pending broker requests. The callback is `~/.local/bin/herdr-ask`. A click answers one pending request. The external broker controls the timeout and the actual operation.
- `~/.local/bin/ws-reviews config` resolves the workspace's model list. The third finder extension applies to an isolated copy of the runner. If the patch no longer matches, leave the third finder off until the extension is updated.
- For Vibe, the launcher expects `~/.local/bin/vibe` to resolve to a Python environment with a linked interpreter. It uses the desktop provider login, a one-use local socket and selected account, trust and preference files. Sessions using this integration receive access to the configured Vibe account.
- For voice, put the virtual environment at `~/.local/share/agent-workspace/voice/env` and the weights at `~/.local/share/agent-workspace/voice/ggml-base.bin`. Dictation inserts draft text. Review it before sending.
- Session data lives under `~/.local/state/agent-workspace`. Do not copy it into the repo. The approval inbox uses `/run/user/<uid>/ws-approvals`.

**First test** — open a disposable chat, split it beside a terminal, toggle the view, and preview a review plan. Verify the repository and branch in the inbox before allowing any real publish.
