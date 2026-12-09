hl.window_rule({
    name = "livecap-captions",
    match = {
        initial_class = "^livecap$",
        initial_title = "^Livecap · 实时双语字幕$",
        xwayland = false,
    },
    float = true,
    pin = true,
    no_initial_focus = true,
    persistent_size = false,
    size = { "min(900, monitor_w)", 150 },
    move = { "(monitor_w - window_w) / 2", "monitor_h - window_h - 65" },
    border_size = 0,
    rounding = 0,
    no_blur = true,
    no_shadow = true,
    opacity = "1.0 override 1.0 override",
})
