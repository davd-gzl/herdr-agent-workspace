// GPUI handles text. Pasting image bytes still needs the system clipboard.
import { exec } from "herdr";

const sh = (script, ...args) => exec("sh", ["-c", script, "sh", ...args]);

// Saves an image on the clipboard to `path` as PNG: true, false when there's
// none, or "missing" when this desktop has no tool to read it.
export async function pasteImage(path) {
  const r = await sh(`
    if command -v osascript >/dev/null 2>&1; then
      osascript - "$1" >/dev/null 2>&1 <<'APPLESCRIPT'
on run argv
  set imgData to the clipboard as «class PNGf»
  set f to open for access (POSIX file (item 1 of argv)) with write permission
  try
    set eof of f to 0
    write imgData to f
    close access f
  on error errMsg
    try
      close access f
    end try
    error errMsg
  end try
end run
APPLESCRIPT
    elif command -v wl-paste >/dev/null 2>&1 && wl-paste --list-types 2>/dev/null | grep -q '^image/png'; then wl-paste --type image/png > "$1"
    elif command -v xclip >/dev/null 2>&1; then xclip -selection clipboard -t image/png -o > "$1" 2>/dev/null
    else exit 3; fi
    if [ -s "$1" ]; then exit 0; else rm -f "$1"; exit 1; fi`, path);
  return r.code === 3 ? "missing" : r.code === 0;
}

export { imageSize } from "./image-size.js";
