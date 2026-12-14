import type { Settings } from "../api/client";

export function sessionConsent(
  settings: Settings,
  mode: "subtitle" | "meeting",
  hasOpenAI: boolean,
) {
  const meeting = mode === "meeting";
  const microphone = meeting && settings.meetingMicrophone;
  const live = meeting && hasOpenAI && settings.liveMeetingSummary;
  const archive = meeting && hasOpenAI && settings.autoAnalyzeMeeting;
  const notes = archive && settings.autoGenerateMeetingNotes;
  const learn =
    archive &&
    settings.provider === "openai" &&
    settings.targetLanguage === "zh" &&
    settings.autoLearnMeetingTerms;
  const provider = settings.provider === "openai" ? "OpenAI" : "Soniox";
  const audio = microphone ? "系统音频与麦克风声音" : "系统音频";
  const tasks = [
    live && "会中摘要",
    archive && (notes ? "会后标题、时间线和纪要" : "会后标题和时间线"),
    learn && "术语提取与查证",
  ].filter(Boolean);
  const notice = [
    `将${audio}发送至 ${provider} 进行实时翻译。`,
    meeting
      ? "录音和转写将保存在本机。"
      : "结束后清除字幕和临时词汇，仅保留用量统计。",
    tasks.length
      ? `将转写内容发送至 OpenAI 用于${tasks.join("、")}，可能额外计费。`
      : "",
    archive ? "长会议会分段请求并合并结果。" : "",
  ].join("");
  return { notice, permissions: { microphone, live, archive, notes, learn } };
}
