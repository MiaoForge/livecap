import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Sparkles, X } from "lucide-react";
import { api } from "../../api/client";
import { NotesDocument } from "../../components/NotesDocument";
import { addAnswer, chatHistory, emptyChat } from "./recordChat";

export function RecordQuestions({
  id,
  open,
  close,
  seek,
  fail,
}: {
  id: number;
  open: boolean;
  close: () => void;
  seek: (ms: number) => void;
  fail: (error: unknown) => void;
}) {
  const [question, setQuestion] = useState("");
  const [chat, setChat] = useState(emptyChat);
  const [asking, setAsking] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open && !asking) {
      input.current?.focus();
      const row = latest.current;
      if (row?.parentElement) {
        row.parentElement.scrollTop = row.offsetTop;
      }
    }
  }, [open, asking, chat]);
  if (!open) return null;

  async function ask() {
    const prompt = question.trim();
    if (asking || !prompt) return;
    setAsking(true);
    try {
      const { answer, compaction } = await api<{
        answer: string;
        compaction: string | null;
      }>("ask_record", {
        id,
        question: prompt,
        history: chatHistory(chat),
        consent: true,
      });
      setChat(addAnswer(chat, { question: prompt, answer }, compaction));
      setQuestion("");
    } catch (reason) {
      fail(reason);
    } finally {
      setAsking(false);
    }
  }

  return (
    <div className="record-ask-float">
      <section
        className="record-ask-panel"
        aria-label="问这条记录"
        onKeyDown={(event) => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing) close();
        }}
      >
        <header>
          <h3>
            <Sparkles size={16} /> 问这条记录
          </h3>
          {chat.turns.length > 0 && (
            <button
              className="ghost"
              disabled={asking}
              onClick={() => {
                setChat(emptyChat);
                setQuestion("");
              }}
            >
              新对话
            </button>
          )}
          <button className="ghost" aria-label="收起提问" onClick={close}>
            <X size={16} />
          </button>
        </header>
        {chat.turns.length ? (
          <div className="record-answer" role="log" aria-label="问答记录">
            {chat.turns.map((turn, i) => (
              <div key={i} ref={i === chat.turns.length - 1 ? latest : null}>
                <p>{turn.question}</p>
                <NotesDocument text={turn.answer} seek={seek} />
              </div>
            ))}
          </div>
        ) : (
          <div className="record-prompts">
            {["提炼核心结论", "列出待办事项", "有哪些未解决的问题？"].map(
              (prompt) => (
                <button
                  key={prompt}
                  disabled={asking}
                  onClick={() => {
                    setQuestion(prompt);
                    input.current?.focus();
                  }}
                >
                  {prompt}
                </button>
              ),
            )}
          </div>
        )}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void ask();
          }}
        >
          <input
            ref={input}
            aria-label="问题"
            maxLength={1000}
            placeholder={
              chat.turns.length ? "继续追问…" : "向 AI 提问关于这场会议的内容…"
            }
            value={question}
            readOnly={asking}
            onChange={(event) => setQuestion(event.target.value)}
          />
          <button
            className="primary"
            aria-label="发送问题"
            disabled={asking || !question.trim()}
          >
            {asking ? "查询中…" : <ArrowUpRight />}
          </button>
        </form>
        <small>
          {chat.compaction && "上下文已压缩 · "}
          追问会发送原文和对话上下文，离开记录后清空对话。
        </small>
      </section>
    </div>
  );
}
