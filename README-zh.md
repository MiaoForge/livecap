<h1 align="center">Livecap</h1>

<p align="center">
  <a href="https://github.com/MiaoForge/livecap/actions/workflows/ci.yml"><img src="https://github.com/MiaoForge/livecap/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status on main" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0--only-blue" alt="License: GPL-3.0-only" /></a>
  <a href="docs/development.md"><img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-blue" alt="Platform: Windows, macOS, and Linux" /></a>
  <a href="https://github.com/MiaoForge/livecap/releases"><img src="https://img.shields.io/github/v/release/MiaoForge/livecap?label=release" alt="Latest release" /></a>
</p>

<p align="center"><a href="README.md">English</a> · <a href="docs/README.md">文档（英文）</a></p>

适用于 Windows、macOS 和 Linux 的实时双语字幕和会议记录工具。

Livecap 翻译电脑正在播放的声音。看视频或参会时，可以在可移动的悬浮窗看字幕，也可以保存会议供事后回顾。

![Livecap 首页，显示字幕翻译和会议翻译两种模式](docs/images/workspace.jpg)

## 从实时字幕到会议回顾

- **字幕翻译**在独立浮窗显示原文和译文。会话结束后清空音频和文字，保留用量。
- **会议翻译**保存录音和转录，支持回听、校对，并可从纪要和时间线跳转到对应的录音位置。
- **知识空间**从公开资料整理领域术语，供后续会话复用。
- **用量**显示字幕、会议和知识准备的预计费用。

Livecap 使用你配置的 OpenAI 或 Soniox API
Key，并通过 Windows 凭据管理器、macOS 钥匙串或 Linux Secret
Service 保存密钥。所选服务会收到当前播放设备的声音，包括其他应用和通知音。会议默认还会采集系统默认麦克风，可在开始前进入「设置 → 通用」关闭“会议麦克风”。详见[使用指南](docs/getting-started.md)。

## 获取 Livecap

[GitHub Releases](https://github.com/MiaoForge/livecap/releases) 提供 Windows
x64 安装包、macOS Apple Silicon 磁盘映像，以及 Linux
x86_64 的 AppImage 和 Arch 安装包。Windows 和 macOS 可在「设置 → 通用」检查更新。

Arch
Linux 和 CachyOS 用户可先[配置签名仓库](https://github.com/MiaoForge/arch-repo#installation)，再执行
`sudo pacman -Syu livecap`。之后可随系统更新。使用 AppImage 时，给下载的文件添加执行权限后即可启动，新版本需手动下载。

### 快速开始

在 **Windows** 上安装 Node.js 24、Rust MSVC 工具链、Visual Studio C++ Build
Tools 和 WebView2，然后在项目目录运行：

```powershell
npm ci
npm run tauri dev
```

在 **macOS 13 及以上的 Apple Silicon Mac** 上安装 Node.js
24、稳定版 Rust 和 Xcode Command Line
Tools（`xcode-select --install`），在终端运行相同命令。首次采集需在系统设置的“隐私与安全性 → 屏幕与系统音频录制”中授权，并按提示重启应用。详见
[macOS 配置与验证指南](docs/macos.md)。

在 **Linux**
上可[从源码构建](docs/development.md#linux)，通过 PulseAudio 或 PipeWire 的 PulseAudio 服务采集系统播放音频及麦克风。

启动后在「设置 → 连接服务」选择 OpenAI 或 Soniox 并保存 API
Key，即可开始字幕翻译或会议翻译。

## 文档

- [使用指南](docs/getting-started.md) — 服务配置、会话模式与本地数据存储
- [开发指南](docs/development.md) — 本地构建、测试与 CI 说明
- [架构文档](docs/architecture.md) — 音频采集、翻译流水线、IPC 与持久化设计
- [发布指南](docs/releases.md) — 签名安装包与更新源配置

## 参与贡献

提交前请阅读[仓库说明](AGENTS.md)并运行 `npm run check`。

## 许可证

[GNU General Public License v3.0 only](LICENSE)（`GPL-3.0-only`）。
