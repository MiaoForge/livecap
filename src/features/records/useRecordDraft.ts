import { useEffect, useImperativeHandle, useRef, useState } from "react";
import type { Ref } from "react";
import { api } from "../../api/client";
import type { RecordDraft } from "../../api/client";

export type LeaveRecord = (leave: () => void) => void;

export function useRecordDraft(
  id: number,
  notes: string | undefined,
  transcriptText: string | undefined,
  guard: Ref<LeaveRecord> | undefined,
  save: (patch: RecordDraft) => Promise<boolean>,
  fail: (reason: unknown) => void,
  busy: boolean,
) {
  const [leave, setLeave] = useState<(() => void) | null>(null);
  const [writing, setWriting] = useState(false);
  const [saved, setSaved] = useState(false);
  const dirty = notes !== undefined || transcriptText !== undefined;
  const queue = useRef(Promise.resolve(true));
  const timer = useRef<number | undefined>(undefined);
  function persist() {
    window.clearTimeout(timer.current);
    queue.current = queue.current.then(async () => {
      try {
        await api("save_record_draft", {
          id,
          draft: { notes, transcriptText },
        });
        return true;
      } catch (error) {
        fail(error);
        return false;
      }
    });
    return queue.current;
  }

  const changed = useRef(false);
  useEffect(() => {
    if (!dirty && !changed.current) return;
    changed.current = dirty;
    setSaved(false);
    let current = true;
    timer.current = window.setTimeout(
      () => {
        void persist().then((ok) => {
          if (current) setSaved(ok);
        });
      },
      dirty ? 450 : 0,
    );
    return () => {
      current = false;
      window.clearTimeout(timer.current);
    };
  }, [notes, transcriptText]);

  useImperativeHandle(guard, () => (next) => {
    if (busy || writing) return;
    if (dirty) setLeave(() => next);
    else next();
  });

  async function commit(keepDraft = false) {
    if (!dirty || writing || busy) return;
    if (!keepDraft && transcriptText !== undefined && !transcriptText.trim()) {
      fail("校对文本不能为空。可保留草稿后离开。");
      return;
    }
    setWriting(true);
    const stored = await persist();
    const ok = keepDraft ? stored : await save({ notes, transcriptText });
    setWriting(false);
    if (ok) {
      setLeave(null);
      leave?.();
    }
  }

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (
        !dirty ||
        event.isComposing ||
        !(event.ctrlKey || event.metaKey) ||
        event.key.toLowerCase() !== "s"
      )
        return;
      event.preventDefault();
      void commit();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });
  return {
    leave,
    cancel: () => setLeave(null),
    commit,
    writing,
    saved: dirty && saved,
    persist,
  };
}
