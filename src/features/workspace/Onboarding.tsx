import { useState } from "react";
import {
  AudioLines,
  Captions,
  Check,
  FileText,
  KeyRound,
  UsersRound,
} from "lucide-react";
import { api } from "../../api/client";
import type { Provider, Settings } from "../../api/client";
import { formatError } from "../../lib/format";
import { useNotify } from "../../components/Notifications";
import { languages } from "../settings/ProductSettings";

const STEPS = [
  { id: 0, label: "欢迎" },
  { id: 1, label: "连接服务" },
  { id: 2, label: "开始使用" },
];

export function Onboarding({
  settings,
  keys,
  mode,
  onModeChange,
  onSaveSettings,
  onKeysChange,
  onFinish,
}: {
  settings: Settings;
  keys: Partial<Record<Provider, boolean>>;
  mode: "subtitle" | "meeting";
  onModeChange: (mode: "subtitle" | "meeting") => void;
  onSaveSettings: (next: Settings) => Promise<void>;
  onKeysChange: (next: Partial<Record<Provider, boolean>>) => void;
  onFinish: () => Promise<void>;
}) {
  const notify = useNotify();
  const [step, setStep] = useState(0);
  const [keyInput, setKeyInput] = useState("");
  const [savingKey, setSavingKey] = useState(false);

  const connected = Boolean(keys[settings.provider]);
  const providerLabel = settings.provider === "openai" ? "OpenAI" : "Soniox";

  async function saveKey() {
    const trimmed = keyInput.trim();
    if (!trimmed) return;
    setSavingKey(true);
    try {
      await api("save_api_key", {
        provider: settings.provider,
        key: trimmed,
      });
      onKeysChange({ ...keys, [settings.provider]: true });
      setKeyInput("");
    } catch (reason) {
      notify(formatError(reason));
    } finally {
      setSavingKey(false);
    }
  }

  return (
    <div className="onboarding-shell">
      <header className="onboarding-top">
        <div className="onboarding-brand">
          <span className="brand-badge" aria-hidden="true">
            <AudioLines size={16} />
          </span>
          <span>Livecap</span>
        </div>
        <ol className="onboarding-stepper" aria-label="配置步骤">
          {STEPS.map((item) => (
            <li
              key={item.id}
              className={
                item.id === step
                  ? "active"
                  : item.id < step
                    ? "completed"
                    : undefined
              }
            >
              <span className="step-num">
                {item.id < step ? <Check size={11} /> : item.id + 1}
              </span>
              <span>{item.label}</span>
            </li>
          ))}
        </ol>
        <button
          type="button"
          className="onboarding-skip"
          onClick={() => void onFinish()}
        >
          跳过
        </button>
      </header>

      <main className="onboarding-body">
        {step === 0 && (
          <section className="onboarding-welcome-grid">
            <div className="onboarding-welcome-copy">
              <h1>
                听懂每一句，
                <br />
                留住好想法。
              </h1>
              <p className="onboarding-lead">
                实时捕捉双语对话，自动沉淀结构化会议纪要。
              </p>
              <div className="onboarding-features">
                <div className="onboarding-feature-card">
                  <span className="feature-icon" aria-hidden="true">
                    <AudioLines size={18} />
                  </span>
                  <div>
                    <strong>实时双语字幕</strong>
                    <span>高精度实时转写与同声传译</span>
                  </div>
                </div>
                <div className="onboarding-feature-card">
                  <span className="feature-icon" aria-hidden="true">
                    <FileText size={18} />
                  </span>
                  <div>
                    <strong>自动会议纪要</strong>
                    <span>AI 自动生成结构化摘要与时间线</span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="primary onboarding-cta"
                onClick={() => setStep(1)}
              >
                开始配置 →
              </button>
            </div>
            <div className="onboarding-preview-stage" aria-hidden="true">
              <div className="onboarding-caption-card">
                <div className="onboarding-caption-bar">
                  <span className="caption-dots">
                    <i className="dot-live" />
                    <i />
                  </span>
                  <span className="caption-wave">
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="caption-lang-pill">EN → 中文</span>
                </div>
                <p className="caption-en">
                  Let&apos;s ship the new compiler pass.
                </p>
                <p className="caption-zh">我们来发布新的编译器优化通道。</p>
              </div>
            </div>
          </section>
        )}

        {step === 1 && (
          <section className="onboarding-card-stage">
            <div className="onboarding-setup-card">
              <div className="onboarding-step-head">
                <h2>连接翻译服务</h2>
                <p>选择语音翻译服务并填入 API Key，密钥仅保存在系统凭据库。</p>
              </div>

              <div className="onboarding-field">
                <label>服务商</label>
                <div className="provider-grid">
                  {(
                    [
                      ["openai", "OpenAI", "双语字幕、实时摘要与会后纪要"],
                      ["soniox", "Soniox", "低延迟多语种实时转写与翻译"],
                    ] as const
                  ).map(([id, title, desc]) => (
                    <button
                      key={id}
                      type="button"
                      className={
                        "provider-option" +
                        (settings.provider === id ? " selected" : "")
                      }
                      onClick={() => {
                        setKeyInput("");
                        void onSaveSettings({ ...settings, provider: id });
                      }}
                    >
                      <div className="provider-option-top">
                        <strong>{title}</strong>
                        {keys[id] && <span className="pill-ok">已连接</span>}
                      </div>
                      <span>{desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="onboarding-field">
                <label htmlFor="onboarding-key">{providerLabel} API Key</label>
                <div className="onboarding-key-row">
                  <div className="key-input-wrap">
                    <KeyRound size={15} aria-hidden="true" />
                    <input
                      id="onboarding-key"
                      type="password"
                      value={keyInput}
                      placeholder={
                        connected
                          ? "已连接，输入新密钥可替换"
                          : `输入 ${providerLabel} API Key`
                      }
                      onChange={(e) => setKeyInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void saveKey();
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    className="primary"
                    disabled={savingKey || !keyInput.trim()}
                    onClick={() => void saveKey()}
                  >
                    {savingKey ? "保存中…" : "保存"}
                  </button>
                </div>
              </div>

              <div className="onboarding-field">
                <label htmlFor="onboarding-lang">默认翻译为</label>
                <select
                  id="onboarding-lang"
                  value={settings.targetLanguage}
                  onChange={(e) =>
                    void onSaveSettings({
                      ...settings,
                      targetLanguage: e.target.value,
                    })
                  }
                >
                  {languages.map(([code, name]) => (
                    <option key={code} value={code}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="onboarding-nav">
                <button
                  type="button"
                  className="ghost"
                  onClick={() => setStep(0)}
                >
                  ← 返回
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={!connected}
                  onClick={() => setStep(2)}
                >
                  继续 →
                </button>
              </div>
            </div>
          </section>
        )}

        {step === 2 && (
          <section className="onboarding-card-stage">
            <div className="onboarding-ready-card">
              <div className="ready-badge" aria-hidden="true">
                <Check size={22} />
              </div>
              <h2>准备就绪</h2>
              <p className="onboarding-lead">
                {connected
                  ? `${providerLabel} 已连接，选择你常用的启动模式。`
                  : "你可以随时在「设置」中连接翻译服务。"}
              </p>
              <div className="onboarding-modes">
                <button
                  type="button"
                  className={
                    "mode-card" + (mode === "subtitle" ? " active" : "")
                  }
                  onClick={() => onModeChange("subtitle")}
                >
                  <div className="mode-card-top">
                    <span className="mode-icon">
                      <Captions size={18} />
                    </span>
                    {mode === "subtitle" && (
                      <span className="mode-check" aria-hidden="true">
                        <Check size={12} />
                      </span>
                    )}
                  </div>
                  <strong>字幕翻译</strong>
                  <span>看视频、直播或课程，悬浮窗实时双语显示</span>
                </button>
                <button
                  type="button"
                  className={
                    "mode-card" + (mode === "meeting" ? " active" : "")
                  }
                  onClick={() => onModeChange("meeting")}
                >
                  <div className="mode-card-top">
                    <span className="mode-icon">
                      <UsersRound size={18} />
                    </span>
                    {mode === "meeting" && (
                      <span className="mode-check" aria-hidden="true">
                        <Check size={12} />
                      </span>
                    )}
                  </div>
                  <strong>会议翻译</strong>
                  <span>同步录音与双语转录，会后自动生成纪要与时间线</span>
                </button>
              </div>
              <div className="onboarding-nav">
                <button
                  type="button"
                  className="ghost"
                  onClick={() => setStep(1)}
                >
                  ← 返回
                </button>
                <button
                  type="button"
                  className="primary"
                  onClick={() => void onFinish()}
                >
                  进入工作空间 →
                </button>
              </div>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
