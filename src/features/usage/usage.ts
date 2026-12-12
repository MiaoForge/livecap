import type { KnowledgeUsage, Usage } from "../../api/client";

export type UsageRow = {
  id: string;
  title: string;
  createdAt: string;
  durationMs: number;
  usage?: Usage | null;
  knowledge?: KnowledgeUsage;
};

export const usageCost = (row: UsageRow) =>
  row.knowledge ? row.knowledge.estimatedUsd : row.usage?.estimated_usd;

export function groupUsage(records: UsageRow[], days: number, today: number) {
  const daily = Array.from({ length: days }, (_, i) => {
    const date = new Date(today);
    date.setDate(date.getDate() - days + 1 + i);
    return {
      day: date.getTime(),
      records: [] as UsageRow[],
      cost: 0,
      minutes: 0,
    };
  });
  const byDay = new Map(daily.map((bucket) => [bucket.day, bucket]));
  const entries = [];
  let total = 0,
    minutes = 0;
  let knownSession = false,
    knownKnowledge = false;
  const parts = [0, 0, 0, 0];
  for (const row of records) {
    const date = new Date(row.createdAt);
    const timestamp = date.getTime();
    const bucket = byDay.get(date.setHours(0, 0, 0, 0));
    if (!bucket) continue;
    entries.push({ timestamp, row, bucket });
    const cost = usageCost(row) ?? 0;
    const duration = row.durationMs / 60000;
    bucket.cost += cost;
    bucket.minutes += duration;
    total += cost;
    minutes += duration;
    knownSession ||= row.usage?.estimated_usd != null;
    knownKnowledge ||= row.knowledge?.estimatedUsd != null;
    parts[0] += row.usage?.transcription_usd ?? 0;
    parts[1] += row.usage?.translation_usd ?? 0;
    parts[2] += row.usage?.analysis_usd ?? 0;
    parts[3] += row.knowledge?.estimatedUsd ?? 0;
  }
  entries.sort((a, b) => b.timestamp - a.timestamp);
  const events = entries.map(({ row, bucket }) => {
    bucket.records.push(row);
    return row;
  });
  return {
    daily,
    events,
    total,
    minutes,
    parts,
    knownSession,
    knownKnowledge,
    known: knownSession || knownKnowledge,
  };
}
