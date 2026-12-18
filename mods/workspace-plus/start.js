import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, home, layout, layoutOptions, run, shared, spaces } from "herdr";

// Layouts predating this option already use the broker. Never infer direct
// access from a failed broker check or a missing workspace.
export const standalone = () => layoutOptions().agent_mode === "standalone";
export const initialFolder = () => standalone() ? home() : home()+"/Projects/agent-workspace";

const choices = [
  ["claude", "Claude Code"],
  ["codex", "Codex"],
  ["vibe", "Mistral Vibe"],
  ["shell", "Terminal"],
];

function available(node) {
  if (node?.id === "conversation-view") return node.active === "start";
  return node?.children?.some(available);
}

function empty() {
  return shared("layout") === "agent-workspace-plus" && available(layout()) &&
    !spaces().some(s => s.active && (s.machine || s.tabs.some(t => t.active)));
}

export class Start {
  constructor(cx) {
    this.handle = cx.focus_handle();
    if (checking()) return;
    // The stack keeps its hidden children alive. Focus only on entry.
    const sync = () => {
      const shown = empty();
      if (shown && !this.visible) {
        this.handle.focus();
        this.opening = false;
      }
      this.visible = shown;
    };
    sync();
    cx.timer.every(250, sync);
  }

  launch(index, cx) {
    if (!choices[index] || this.opening || !empty()) return;
    const [id] = choices[index];
    const space = spaces().find(s => s.active);
    const args = id === "shell" ? {} : {argv:standalone() ? [id] : [
      home()+"/.config/herdr-app/mods/workspace-plus/bin/ws-session",
      "start", "--id-env", "HC_TERMINAL_ID", id,
    ]};
    this.opening = true;
    cx.timer.after(1500, () => { this.opening = false; });
    if (space) run("tab.new", {space:space.id, ...args});
    else run("space.new", {machine:"", folder:initialFolder(), ...args});
  }

  render(t) {
    const space = spaces().find(s => s.active);
    const directory = space?.folder || initialFolder();
    const folder = directory.startsWith(home()+"/") ? "~"+directory.slice(home().length) : directory;
    const rows = choices.map(([id, label], i) => {
      const icon = id === "vibe"
        ? div().size(17).rounded(4).bg("#fa621a").text_color("#ffffff").font_semibold().text_size(12).flex().items_center().justify_center().child("M")
        : id === "shell" ? svg("icons/shell.svg").size(17).text_color(t.muted)
        : image("icons/"+id+".svg").size(17);
      return h_flex().id("launch-"+id).h(39).w_full().flex_none().gap(10).px(10).rounded(7)
        .items_center().cursor_pointer().hover(s=>s.bg(t.hover)).accessibility_label(label+" · "+(i+1))
        .on_click((_,cx)=>this.launch(i,cx))
        .child(icon).child(div().flex_1().text_size(14).child(label))
        .child(div().w(23).h(21).rounded(5).bg(t.chrome).text_color(t.muted).text_size(12)
          .flex().items_center().justify_center().child(String(i+1)));
    });
    return v_flex().id("start-session").size_full().min_w(0).bg(t.background).text_color(t.foreground)
      .track_focus(this.handle).on_key_down((event,cx)=>{
        if (!this.handle.is_focused() || event.is_held || !/^[1-4]$/.test(event.keystroke) || !empty()) return;
        cx.stop_propagation();
        this.launch(Number(event.keystroke)-1,cx);
      })
      .on_mouse_down("left",()=>this.handle.focus())
      .items_center().justify_center().px(14)
      .child(v_flex().w_full().max_w(322).min_w(0).gap(2)
        .child(div().px(10).text_size(19).font_semibold().child("New session"))
        .child(div().px(10).pb(10).truncate().text_size(12).text_color(t.muted)
          .child((directory===home()?"~":folder)+(standalone()?"  ·  Local CLI permissions":"  ·  Workspace broker")))
        .children(rows));
  }
}
