import { expect, it } from "vitest";
import { addAnswer, chatHistory, emptyChat } from "./recordChat";

it("keeps visible history but sends only the latest checkpoint and tail", () => {
  const first = { question: "Who?", answer: "Alex [S1]" };
  const next = { question: "When?", answer: "Friday [S2]" };
  const one = addAnswer(emptyChat, first, null);
  expect(chatHistory(one)).toEqual({ turns: [first], compaction: null });
  const two = addAnswer(one, next, "first");
  expect(two.turns).toEqual([first, next]);
  expect(chatHistory(two)).toEqual({ turns: [next], compaction: "first" });
  const three = addAnswer(two, first, null);
  expect(chatHistory(three).turns).toEqual([next, first]);
  const four = addAnswer(three, next, "second");
  expect(chatHistory(four)).toEqual({ turns: [next], compaction: "second" });
  expect(emptyChat.turns).toEqual([]);
});
