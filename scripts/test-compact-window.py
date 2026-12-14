"""Exercise the built workspace at narrow widths with Linux's WebKitGTK."""

import json
from pathlib import Path

import gi

gi.require_versions({"Gtk": "3.0", "WebKit2": "4.1"})
from gi.repository import GLib, Gtk, WebKit2

dist = Path("dist").resolve()
html = (dist / "index.html").read_text().replace('"/assets/', '"./assets/')
config = json.loads(Path("src-tauri/tauri.conf.json").read_text())
main = next(w for w in config["app"]["windows"] if w["label"] == "main")

# Check the actual controls after React renders and after changing modes.
probe = """
(() => {
  const cards = document.querySelectorAll(".native-mode-picker button");
  const meeting = cards[1];
  if (!meeting) return "waiting for home";
  const visible = node => {
    if (!node) return false;
    const r = node.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.left >= 0 && r.top >= 0 &&
      r.right <= innerWidth && r.bottom <= innerHeight;
  };
  if (document.documentElement.scrollWidth > innerWidth)
    return "horizontal overflow";
  if (![...cards].every(visible)) return "mode picker clipped";
  if (!visible(document.querySelector(".native-start .primary")))
    return "start button clipped";
  if (![...document.querySelectorAll('a[href="#settings"]')].some(visible))
    return "settings unreachable";
  if (meeting.getAttribute("aria-pressed") !== "true") {
    meeting.click();
    return "waiting for meeting mode";
  }
  return visible(document.querySelector(".launch-topic-input"))
    ? "ok" : "meeting topic clipped";
})()
"""


def check(width, height):
    if main["minWidth"] > width or main["minHeight"] > height:
        raise RuntimeError("Native minimum size prevents compact layout")
    window = Gtk.Window()
    window.set_default_size(width, height)
    context = WebKit2.WebContext.new_ephemeral()
    view = WebKit2.WebView.new_with_context(context)
    view.get_settings().set_allow_file_access_from_file_urls(True)
    window.add(view)
    window.show_all()
    result = "timeout"

    def measured(webview, task):
        nonlocal result
        result = webview.evaluate_javascript_finish(task).to_string()
        if result == "ok":
            Gtk.main_quit()
        else:
            GLib.timeout_add(100, measure)

    def measure():
        view.evaluate_javascript(probe, -1, None, None, None, measured)

    view.load_html(html, dist.as_uri() + "/")
    GLib.timeout_add(100, measure)
    timer = GLib.timeout_add_seconds(10, Gtk.main_quit)
    Gtk.main()
    window.destroy()
    if result != "ok":
        raise RuntimeError(f"{width}x{height}: {result}")
    GLib.source_remove(timer)
    print(f"{width}x{height}: controls visible")


for size in [(630, 690), (480, 480), (761, 620), (1280, 900)]:
    check(*size)
