import {
  Graph,
  layout,
  type GraphLabel,
  type NodeLabel,
  type EdgeLabel,
} from "@dagrejs/dagre";
import type { RecordDiagram } from "../api/client";

// Estimate glyph widths in em units, preserving Unicode code points.
function wrap(label: string, limit: number, size: number) {
  const lines: string[] = [];
  let line = "",
    width = 0,
    longest = 0;
  for (const char of label.trim().replace(/\s+/g, " ")) {
    const units = /[ -~]/.test(char) ? (/[MW@]/.test(char) ? 1 : 0.67) : 1.05;
    if (width + units > limit) {
      lines.push(line.trim());
      line = "";
      width = 0;
    }
    line += char;
    width += units;
    longest = Math.max(longest, width);
  }
  if (line.trim()) lines.push(line.trim());
  return { lines, width: Math.ceil(longest * size) };
}

const palette = {
  start: ["#e0f0ec", "#a0cec0", "#18594d"],
  middle: ["#e8effc", "#b7cbed", "#294f83"],
  end: ["#fbefd9", "#e7c992", "#824d15"],
};

export function diagramLayout(diagram: RecordDiagram) {
  const graph = new Graph<GraphLabel, NodeLabel, EdgeLabel>({
    multigraph: true,
  });
  graph.setGraph({
    rankdir:
      diagram.nodes.length === 2 ||
      diagram.nodes.some(
        (node) =>
          diagram.edges.filter((e) => e.from === node.id || e.to === node.id)
            .length >= 4,
      )
        ? "LR"
        : "TB",
    nodesep: 22,
    edgesep: 18,
    ranksep: 40,
    marginx: 16,
    marginy: 16,
  });
  const nodes = diagram.nodes.map((node, i) => {
    const { lines, width } = wrap(node.label, 11, 15);
    const box = {
      width: Math.max(108, width + 32),
      height: 24 + lines.length * 21 + (node.startMs != null ? 21 : 0),
    };
    const color = !diagram.edges.some((e) => e.to === node.id)
      ? palette.start
      : diagram.edges.some((e) => e.from === node.id)
        ? palette.middle
        : palette.end;
    const key = String(i);
    graph.setNode(key, box);
    return { ...node, ...box, key, lines, color };
  });
  const keys = new Map(nodes.map((n) => [n.id, n.key]));
  const edges = diagram.edges.map(({ from, to, label }, i) => {
    const { lines, width } = wrap(label, 10, 12);
    const edge = { v: keys.get(from)!, w: keys.get(to)!, name: String(i) };
    const box = {
      width: lines.length ? width + 16 : 0,
      height: lines.length ? lines.length * 17 + 6 : 0,
    };
    graph.setEdge(edge, { ...box, labelpos: "c" });
    return { edge, lines, ...box };
  });
  layout(graph);
  return {
    width: graph.graph().width!,
    height: graph.graph().height!,
    nodes: nodes.map((node) => {
      const { x, y } = graph.node(node.key);
      return { ...node, x: x! - node.width / 2, y: y! - node.height / 2 };
    }),
    edges: edges.map(({ edge, ...label }) => {
      const { points, x, y } = graph.edge(edge);
      return { ...label, points: points!, x: x!, y: y! };
    }),
  };
}

export type DiagramLayout = ReturnType<typeof diagramLayout>;
