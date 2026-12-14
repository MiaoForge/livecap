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
((width, height) => {
  if (innerWidth !== width || innerHeight !== height)
    return "unexpected viewport " + innerWidth + "x" + innerHeight;
  const cards = document.querySelectorAll(".native-mode-picker button");
  const meeting = cards[1];
  const visible = node => {
    if (!node) return false;
    const r = node.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.left >= 0 && r.top >= 0 &&
      r.right <= innerWidth && r.bottom <= innerHeight;
  };
  if (document.documentElement.scrollWidth > innerWidth)
    return location.hash + " horizontal overflow";
  const pages = [
    ["session", ".session-stop"],
    ["records", ".records-empty .primary"],
    ["usage", ".usage-empty"],
    ["knowledge", ".knowledge-prepare .setup-footer .primary"],
    ["settings", '[aria-label="会后自动分析"]'],
  ];
  const index = pages.findIndex(([page]) => location.hash === "#" + page);
  if (index >= 0) {
    const [page, selector] = pages[index];
    const target = document.querySelector(selector);
    if (page === "settings" && !target) {
      const tabs = [...document.querySelectorAll(".settings-subnav button")];
      tabs.find(tab => tab.textContent === "知识与存储")?.click();
    }
    if (!target || !target.offsetWidth) return "waiting for " + page;
    target.scrollIntoView({block: "center", inline: "nearest"});
    if (!visible(target)) return page + " control clipped";
    if (index === pages.length - 1) return "ok";
    location.hash = pages[index + 1][0];
    return "leaving " + page;
  }
  if (!meeting) return "waiting for home";
  if (![...cards].every(visible)) return "mode picker clipped";
  if (!visible(document.querySelector(".native-start .primary")))
    return "start button clipped";
  if (![...document.querySelectorAll('a[href="#settings"]')].some(visible))
    return "settings unreachable";
  if (meeting.getAttribute("aria-pressed") !== "true") {
    meeting.click();
    return "waiting for meeting mode";
  }
  if (!visible(document.querySelector(".launch-topic-input")))
    return "meeting topic clipped";
  location.hash = pages[0][0];
  return "leaving home";
})(%d, %d)
"""


def check(width, height):
    if main["minWidth"] > width or main["minHeight"] > height:
        raise RuntimeError("Native minimum size prevents compact layout")
    # Tiling compositors can override every requested window size.
    window = Gtk.OffscreenWindow()
    window.set_default_size(width, height)
    context = WebKit2.WebContext.new_ephemeral()
    view = WebKit2.WebView.new_with_context(context)
    view.get_settings().set_hardware_acceleration_policy(
        WebKit2.HardwareAccelerationPolicy.NEVER
    )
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
        view.evaluate_javascript(
            probe % (width, height), -1, None, None, None, measured
        )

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
