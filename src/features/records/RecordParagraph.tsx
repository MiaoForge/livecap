import { memo } from "react";
import { SearchText } from "./SearchText";
import { Pencil } from "lucide-react";
import type { CaptionSegment } from "../../domain/captions";
import type { RecordLanguage, searchRecord } from "../../domain/recordSearch";
import type { timedSentences } from "../../domain/recordSentences";
import { time } from "../../lib/format";

type Props = {
  source: CaptionSegment;
  index: number;
  translation?: CaptionSegment;
  language: RecordLanguage;
  query: string;
  sentences: ReturnType<typeof timedSentences>;
  active: boolean;
  activeSentence: number;
  audioAvailable: boolean;
  seek: (ms: number) => void;
  edit: (draft: { id: string; text: string; speaker: string }) => void;
};

const RecordParagraph = memo(function RecordParagraph({
  source,
  index,
  translation,
  language,
  query,
  sentences,
  active,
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
    <article
      id={"record-segment-" + index}
      className={active ? "playing" : undefined}
      aria-current={active || undefined}
    >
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
              <SearchText text={sentence.text} query={query} />
            </span>
          ))}
        </p>
      )}
      {language !== "original" && translation && (
        <p className="translated">
          <SearchText text={translation.text} query={query} />
          {editButton(translation, "校对译文")}
        </p>
      )}
    </article>
  );
});

type ListProps = Pick<
  Props,
  "language" | "query" | "audioAvailable" | "seek" | "edit"
> &
  ReturnType<typeof searchRecord> & {
    sentenceGroups: Props["sentences"][];
    currentIndex: number;
    currentSentence: number;
  };

const noSentences: Props["sentences"] = [];

export const RecordParagraphs = memo(function RecordParagraphs({
  rows,
  independent,
  sentenceGroups,
  currentIndex,
  currentSentence,
  ...controls
}: ListProps) {
  return (
    <>
      {rows.map(({ source, index, translation }) => (
        <RecordParagraph
          key={source.id}
          source={source}
          index={index}
          translation={translation}
          sentences={sentenceGroups[index] ?? noSentences}
          active={index === currentIndex}
          activeSentence={index === currentIndex ? currentSentence : -1}
          {...controls}
        />
      ))}
      {independent.length > 0 && (
        <section>
          <h3>译文</h3>
          {independent.map((t) => (
            <p key={t.id}>
              <SearchText text={t.text} query={controls.query} />
            </p>
          ))}
        </section>
      )}
    </>
  );
});
