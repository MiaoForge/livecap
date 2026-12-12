import { memo } from "react";
import { Pencil } from "lucide-react";
import type { CaptionSegment } from "../../domain/captions";
import type { RecordLanguage } from "../../domain/recordSearch";
import type { timedSentences } from "../../domain/recordSentences";
import { time } from "../../lib/format";

type Props = {
  source: CaptionSegment;
  index: number;
  translation?: CaptionSegment;
  language: RecordLanguage;
  sentences: ReturnType<typeof timedSentences>;
  activeSentence: number;
  audioAvailable: boolean;
  seek: (ms: number) => void;
  edit: (draft: { id: string; text: string; speaker: string }) => void;
};

export const RecordParagraph = memo(function RecordParagraph({
  source,
  index,
  translation,
  language,
  sentences,
  activeSentence,
  audioAvailable,
  seek,
  edit,
}: Props) {
  function editButton(segment: CaptionSegment, label: string) {
    return (
      <button
        className="paragraph-edit"
        aria-label={label}
        onClick={() =>
          edit({
            id: segment.id,
            text: segment.text,
            speaker: segment.speaker || "",
          })
        }
      >
        <Pencil />
      </button>
    );
  }
  const stamp = time(source.startMs ?? 0);
  return (
    <article id={"record-segment-" + index}>
      <header>
        <span>◉ {source.speaker ? "说话人 " + source.speaker : "发言者"}</span>
        <button
          disabled={!audioAvailable || source.startMs == null}
          onClick={() => seek(source.startMs ?? 0)}
        >
          {stamp}
        </button>
        {language !== "translation" && editButton(source, "校对段落 " + stamp)}
      </header>
      {language !== "translation" && (
        <p>
          {sentences.map((sentence, i) => (
            <span
              key={i}
              data-record-sentence={index + "-" + i}
              className={
                i === activeSentence ? "record-sentence-active" : undefined
              }
            >
              {sentence.text}
            </span>
          ))}
        </p>
      )}
      {language !== "original" && translation && (
        <p className="translated">
          {translation.text}
          {editButton(translation, "校对译文")}
        </p>
      )}
    </article>
  );
});
