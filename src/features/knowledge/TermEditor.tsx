import { useState } from "react";
import { api, type Knowledge } from "../../api/client";
import { Dialog } from "../../components/Dialog";
import type { Term } from "./termBrowser";

export function TermEditor({
  entry,
  libraryId,
  save,
  fail,
}: {
  entry: Term;
  libraryId: string;
  save: (cache: Knowledge) => void | Promise<void>;
  fail: (error: unknown) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const close = () => {
    if (!busy) setOpen(false);
  };
  async function submit(data: FormData) {
    setBusy(true);
    try {
      const next = await api<Knowledge>("revise_term", {
        libraryId,
        term: entry.term,
        translation: String(data.get("translation")),
        aliases: String(data.get("aliases"))
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
      });
      await save(next);
      setOpen(false);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button onClick={() => setOpen(true)}>编辑译法与别名</button>
      {open && (
        <Dialog title={entry.term} close={close}>
          <form
            className="term-editor"
            onSubmit={(e) => {
              e.preventDefault();
              void submit(new FormData(e.currentTarget));
            }}
          >
            <label>
              字幕译法
              <input
                name="translation"
                required
                defaultValue={entry.translation}
              />
            </label>
            <label>
              别名（每行一个，最多 8 个）
              <textarea
                name="aliases"
                rows={5}
                defaultValue={entry.aliases?.join("\n")}
              />
            </label>
            <p>下次会话生效。重新生成此领域资料会覆盖手动修改。</p>
            <div className="dialog-actions">
              <button type="button" disabled={busy} onClick={close}>
                取消
              </button>
              <button className="primary" disabled={busy}>
                保存
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </>
  );
}
