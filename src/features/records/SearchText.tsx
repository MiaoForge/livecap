import { memo } from "react";

// Treat queries literally, including punctuation in technical transcripts.
export const SearchText = memo(function SearchText({
  text,
  query,
}: {
  text: string;
  query: string;
}) {
  if (!query) return text;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text
    .split(new RegExp("(" + escaped + ")", "iu"))
    .map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
});
