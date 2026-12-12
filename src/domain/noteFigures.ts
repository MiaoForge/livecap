import type { RecordDiagram } from "../api/client";

function groups(diagram: RecordDiagram) {
  const pending = new Set(diagram.nodes.map((node) => node.id));
  const result: RecordDiagram[] = [];
  for (const root of diagram.nodes) {
    if (!pending.delete(root.id)) continue;
    const ids = new Set([root.id]);
    for (const id of ids) {
      for (const { from, to } of diagram.edges) {
        const next = from === id ? to : to === id ? from : undefined;
        if (next && pending.delete(next)) ids.add(next);
      }
    }
    if (ids.size < 2) continue;
    result.push({
      nodes: diagram.nodes.filter((node) => ids.has(node.id)),
      edges: diagram.edges.filter(
        ({ from, to }) => ids.has(from) && ids.has(to) && from !== to,
      ),
    });
  }
  return result;
}

const normalize = (s: string) => s.toLowerCase().replace(/[\s*_]/g, "");

// Keep a connected figure intact. Prefer shared citations, then matching
// terminology. Older archives have timestamps but no source IDs.
export function placeFigures(
  diagram: RecordDiagram,
  sections: string[],
  sourceTimes: readonly (number | null)[] = [],
) {
  const anchors = sections.map((section) => {
    const ids = new Set(
      Array.from(section.matchAll(/\[S(\d+)\]/g), (m) => Number(m[1])),
    );
    return {
      ids,
      text: normalize(section),
      times: new Set(Array.from(ids, (id) => sourceTimes[id - 1])),
    };
  });
  const figures = sections.map(
    (): { group: RecordDiagram; matched: boolean }[] => [],
  );
  for (const group of groups(diagram)) {
    let best = 0;
    let target = sections.length - 1;
    anchors.forEach(({ ids, times, text }, index) => {
      let score = 0;
      for (const node of group.nodes) {
        if (
          node.sourceId != null
            ? ids.has(node.sourceId)
            : node.startMs != null && times.has(node.startMs)
        )
          score += 3;
        const label = normalize(node.label);
        if (label.length > 1 && text.includes(label)) score++;
      }
      // A later topic section wins ties with the opening conclusions.
      if (score > 0 && score >= best) {
        best = score;
        target = index;
      }
    });
    figures[target]?.push({ group, matched: best > 0 });
  }
  return figures;
}

// Only compare explicit, identical units. Leave missing values, ranges,
// dates and unlabelled numbers as text.
export function comparisonBars(rows: string[][], column: number) {
  if (rows.length < 2) return;
  const values: number[] = [];
  let unit = "";
  let max = 0;
  for (const row of rows) {
    const cell = row[column]?.replace(/\*\*|\[S\d+\]/g, "").trim();
    const match = cell?.match(
      /^(\d+(?:\.\d+)?)\s*(%|ms|s|min|KB|MB|GB|毫秒|秒|分钟|小时|元|万元)$/,
    );
    if (!match || (unit && unit !== match[2])) return;
    unit = match[2];
    const value = Number(match[1]);
    if (!Number.isFinite(value)) return;
    values.push(value);
    max = Math.max(max, value);
  }
  if (values.every((value) => value === max)) return;
  if (unit === "%" && max < 100) max = 100;
  return values.map((value) => (value / max) * 100);
}
