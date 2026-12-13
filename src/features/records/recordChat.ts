type Turn = { question: string; answer: string };

export type Chat = {
  turns: Turn[];
  compaction: string | null;
  firstUncompressed: number;
};

export const emptyChat: Chat = {
  turns: [],
  compaction: null,
  firstUncompressed: 0,
};

export function chatHistory(chat: Chat) {
  return {
    compaction: chat.compaction,
    turns: chat.turns.slice(chat.firstUncompressed),
  };
}

export function addAnswer(
  chat: Chat,
  turn: Turn,
  compaction: string | null,
): Chat {
  return {
    turns: [...chat.turns, turn],
    compaction: compaction ?? chat.compaction,
    // A compaction may precede the answer in the same response. Keep the
    // latest question and answer together for the next follow-up.
    firstUncompressed: compaction ? chat.turns.length : chat.firstUncompressed,
  };
}
