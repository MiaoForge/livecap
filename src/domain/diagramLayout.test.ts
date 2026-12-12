import { expect, it } from "vitest";
import { diagramLayout } from "./diagramLayout";

it("routes cycles and parallel edges around long labels", () => {
  const label = "输入与输出之间的复杂依赖关系".repeat(4);
  const graph = diagramLayout({
    nodes: ["a", "b", "c", "d"].map((id) => ({
      id,
      label: id === "b" ? label : id,
      startMs: null,
    })),
    edges: [
      ["a", "b"],
      ["a", "b"],
      ["b", "c"],
      ["c", "a"],
      ["c", "d"],
    ].map(([from, to], i) => ({
      from,
      to,
      label: i ? "连接" : "示例".repeat(25),
    })),
  });
  expect(graph.nodes[1].lines.join("")).toBe(label);
  for (const [i, node] of graph.nodes.entries()) {
    expect(node.x).toBeGreaterThanOrEqual(0);
    expect(node.y + node.height).toBeLessThanOrEqual(graph.height);
    for (const other of graph.nodes.slice(i + 1)) {
      expect(
        node.x + node.width <= other.x ||
          other.x + other.width <= node.x ||
          node.y + node.height <= other.y ||
          other.y + other.height <= node.y,
      ).toBe(true);
    }
  }
  expect(graph.edges).toHaveLength(5);
  for (const edge of graph.edges) {
    expect(edge.points.length).toBeGreaterThan(1);
    expect(Number.isFinite(edge.x + edge.y)).toBe(true);
  }
});
