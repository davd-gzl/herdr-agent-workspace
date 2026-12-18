// Adapted from Herdr App 0.1.21 new-menu for session routing, pane splits and budgeted tasks.
import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, home, theme, spaces, panes, knownAgents, run, openOverlay, closeOverlay, props, window, keys, shared, setShared, layoutOptions } from "herdr";

// The last agents each machine reported, shown at once while knownAgents() checks again.
const KNOWN = "new-menu.agents";

function formatShortcut(keys, mac) {
  const labels = mac
    ? { control: "⌃", alt: "⌥", shift: "⇧", platform: "⌘", function: "Fn" }
    : { control: "Ctrl", alt: "Alt", shift: "⇧", platform: "Super", function: "Fn" };
  const modifier = new Map([
    ["ctrl", "control"], ["alt", "alt"], ["shift", "shift"], ["fn", "function"],
    ["cmd", "platform"], ["super", "platform"], ["win", "platform"],
    ["secondary", mac ? "platform" : "control"],
  ]);
  const keyLabels = new Map([...Object.entries(labels), ["escape", "Esc"], ["pageup", "Page Up"], ["pagedown", "Page Down"]]);
  const lowerAscii = text => text.replace(/[A-Z]/g, letter => letter.toLowerCase());

  return (keys ?? "").split(/\p{White_Space}+/u).filter(Boolean).map(stroke => {
    const parts = stroke.split("-");
    const held = new Set();
    let key;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const lower = lowerAscii(part);
      const mod = modifier.get(lower);
      if (mod) {
        held.add(mod);
      } else if (i === parts.length - 1) {
        if (/^[A-Z]$/.test(part)) held.add("shift");
        key = lower;
      } else if (parts[i + 1] === "" && stroke.endsWith("-")) {
        key = "-";
        break;
      } else if (parts[i + 1].length > 1 && parts[i + 1].startsWith(">")) {
        key = part;
        i++;
      } else {
        return stroke;
      }
    }
    // A modifier-only stroke presses the first held key in GPUI's priority order.
    if (key === undefined) {
      key = ["shift", "control", "alt", "platform", "function"].find(mod => held.has(mod));
      if (key === undefined) return stroke;
      held.delete(key);
    }
    const first = [...key][0] ?? "";
    const label = keyLabels.get(key) ?? first.toUpperCase() + key.slice(first.length);
    return [...Object.keys(labels).filter(mod => held.has(mod)).map(mod => labels[mod]), label].join(mac ? "" : " ");
  }).join(", ");
}

function shortcut(name) {
  const k = keys().find(b => b.section === "global" && b.action === name);
  return formatShortcut(k?.keys, window()?.platform === "macos");
}

export default class NewMenu extends View {
  init(_props, cx) {
    const machine = spaces().find(s => s.active)?.machine;
    const where = machine ?? "";
    this.agents = shared(KNOWN)?.[where] ?? [];
    this.handle = cx.focus_handle();
    this.handle.focus();
    if (checking()) return;
    cx.spawn(async cx => {
      try {
        this.agents = await knownAgents({ on: machine });
        setShared(KNOWN, { ...shared(KNOWN), [where]: this.agents });
      }
      catch { this.failed = true; }
      cx.notify();
    });
  }
  row(id, icon, name, action, hint = "", enabled = true) {
    const t = theme();
    return h_flex().id(id).h(31).px(9).gap(10).rounded(7).items_center().flex_none()
      .text_color(enabled ? t.foreground : t.dim).when(enabled, el => el.hover(s => s.bg(t.selected)))
      .on_click(() => { if (enabled) { closeOverlay(props().overlay); action(); } })
      .child(icon).child(div().flex_1().child(name)).child(div().text_size(11).text_color(t.dim).child(hint));
  }
  render() {
    const t = theme();
    const space = spaces().find(s => s.active);
    const split = props()?.split;
    const direction = split?.direction==="down" ? "down" : "right";
    const beside = argv => {
      if (!space?.tabs.some(tab => tab.active && tab.id === split.tab)) return;
      if (!panes().some(p => p.tab === split.tab && p.pane === split.pane && p.terminal === split.terminal)) return;
      setShared("workspace.splitChat",{...split,shell:!argv,until:Date.now()+20000});
      run("pane.split", {pane:split.pane, direction, ...(argv ? {argv} : {})});
    };
    const launch = (argv, workspace) => {
      if (split) return beside(argv);
      const args = argv ? {argv} : {};
      if (space) run("tab.new", {space:space.id, ...args});
      else run("space.new", {machine:"", folder:workspace ? home()+"/Projects/agent-workspace" : home(), ...args});
    };
    const chatAgent = agent => {
      const tool=agent.run?.[0]?.split("/").pop();
      return ({"claude-code":"claude",claude:"claude",codex:"codex",vibe:"vibe"})[agent.key] ||
        (["claude","codex","vibe"].includes(tool) ? tool : null);
    };
    const startAgent = agent => {
      const id=chatAgent(agent);
      const scoped = !space?.machine && id && layoutOptions().agent_mode !== "standalone";
      const argv = scoped ? [home()+"/.config/herdr-app/mods/workspace-plus/bin/ws-session","start","--id-env","HC_TERMINAL_ID",id] : agent.run;
      launch(argv,scoped);
    };
    const local=layoutOptions().agent_mode!=="standalone" && space?.folder===home()+"/Projects/agent-workspace" && !space.machine;
    const installed = this.agents.filter(a => a.installed && (!split || chatAgent(a)));
    const choices = split || this.failed ? installed : [...installed, ...this.agents.filter(a => !a.installed).slice(0, 2)];
    const rows = Math.max(1, choices.length + (this.failed ? 1 : 0));
    const menu = v_flex().min_h(0).w_full().h(split ? Math.min(320, 72 + rows * 31) : Math.min(491, (local?198:167) + rows * 31)).bg(t.popover).p(5).text_size(12.8)
      .id("new-menu").track_focus(this.handle)
      .on_key_down((e) => {
        if (e.modifiers.control || e.modifiers.platform || e.modifiers.alt) return;
        const agent = /^[1-9]$/.test(e.key) ? installed[Number(e.key) - 1] : null;
        if (!agent) return;
        closeOverlay(props().overlay);
        startAgent(agent);
      })
      .child(this.row("terminal", svg("icons/shell.svg").size(14), "Terminal", () => launch(null,layoutOptions().agent_mode!=="standalone"), shortcut(split ? "pane.split:"+direction : "tab.new")))
      .child(div().px(9).pt(8).pb(4).text_size(11).text_color(t.dim).child(split ? "Split "+direction+" with" : "Start an agent"))
      .child(v_flex().flex_1().min_h(0).overflow_y_scrollbar()
        .children(choices.map((a, i) => this.row(a.key, a.tint ? svg(a.icon).size(14).text_color(t.foreground) : image(a.icon).size(14), a.name,
          () => startAgent(a), a.installed ? (i < 9 ? String(i + 1) : "") : "not installed", a.installed)))
        .when(this.failed || this.agents.length === 0, el => el.child(div().px(9).py(6).text_color(t.dim).child(this.failed ? "Could not check installed agents" : "Checking installed agents…"))));
    if (split) return menu;
    return menu.child(div().h(1).mx(4).my(5).bg(t.border))
      .when(local,el=>el.child(this.row("budget",div().w(14).child("$"),"Run with budget…",
        ()=>openOverlay({mod:"workspace-plus",kind:"dialog",width:580,props:{screen:"budget"}}))))
      .child(this.row("space", div().w(14).child("+"), "New space", () => run("space.new"), shortcut("space.new")))
      .child(this.row("worktree", svg("mods/workspace-chrome/branch.svg").size(14), "New worktree…", () => openOverlay({ mod: "worktree", kind: "dialog", width: 460, height: 280, props: { space: space?.id, folder: panes().find(p => p.focused)?.cwd, action: "new" } }), "", Boolean(space)))
      .child(this.row("worktree-open", svg("mods/workspace-chrome/branch.svg").size(14), "Open worktree\u2026", () => openOverlay({ mod: "worktree", kind: "dialog", width: 560, height: 480, props: { space: space?.id, folder: panes().find(p => p.focused)?.cwd, action: "open" } }), "", Boolean(space)));
  }
}
