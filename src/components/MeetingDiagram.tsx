import { type CSSProperties, useId, useMemo, useRef, useState } from "react";
import { Download, Maximize2, Network } from "lucide-react";
import type { RecordDiagram } from "../api/client";
import { diagramLayout, type DiagramLayout } from "../domain/diagramLayout";
import { downloadBlob, time } from "../lib/format";

type Props = {
  diagram: RecordDiagram;
  title: string;
  seek?: (ms: number) => void;
  seekLabel: string;
};

function Drawing({
  scene,
  title,
  seek,
  seekLabel,
}: Omit<Props, "diagram"> & {
  scene: DiagramLayout;
}) {
  const marker = useId().replace(/:/g, "");
  const { width, height, edges, nodes } = scene;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      role="group"
      aria-label={title}
      fontFamily="system-ui, sans-serif"
      textAnchor="middle"
    >
      <defs>
        <marker
          id={marker}
          markerWidth="7"
          markerHeight="7"
          refX="6"
          refY="3.5"
          orient="auto"
        >
          <path d="M0 0 L7 3.5 L0 7 L1.8 3.5Z" fill="#779185" />
        </marker>
      </defs>
      {edges.map(({ points }, i) => (
        <polyline
          key={i}
          points={points.map((p) => p.x + "," + p.y).join(" ")}
          fill="none"
          stroke="#779185"
          strokeWidth="1.6"
          strokeLinejoin="round"
          markerEnd={`url(#${marker})`}
        />
      ))}
      {edges.map(
        ({ x, y, width, height, lines }, i) =>
          lines.length > 0 && (
            <g key={i} transform={`translate(${x} ${y})`}>
              <rect
                x={-width / 2}
                y={-height / 2}
                width={width}
                height={height}
                rx="6"
                fill="white"
              />
              {lines.map((line, j) => (
                <text
                  key={j}
                  y={-height / 2 + 16 + j * 17}
                  fill="#52675f"
                  fontSize="12"
                >
                  {line}
                </text>
              ))}
            </g>
          ),
      )}
      {nodes.map(
        ({ id, x, y, width, height, lines, label, startMs, color }) => {
          const jump =
            seek && startMs != null ? () => seek(startMs) : undefined;
          return (
            <g
              key={id}
              transform={`translate(${x} ${y})`}
              role={jump ? "button" : undefined}
              tabIndex={jump ? 0 : undefined}
              aria-label={
                jump
                  ? seekLabel + " " + time(startMs!) + " " + label
                  : undefined
              }
              onClick={jump}
              onKeyDown={
                jump &&
                ((e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    jump();
                  }
                })
              }
            >
              <rect
                width={width}
                height={height}
                rx="12"
                fill={color[0]}
                stroke={color[1]}
              />
              {lines.map((line, j) => (
                <text
                  key={j}
                  x={width / 2}
                  y={28 + j * 21}
                  fontSize="15"
                  fontWeight="600"
                  fill={color[2]}
                >
                  {line}
                </text>
              ))}
              {startMs != null && (
                <text
                  x={width / 2}
                  y={height - 13}
                  fill={color[2]}
                  fontSize="12"
                >
                  {time(startMs)}
                </text>
              )}
            </g>
          );
        },
      )}
    </svg>
  );
}

async function exportScene(scene: DiagramLayout) {
  const { convertToExcalidrawElements, serializeAsJSON } =
    await import("@excalidraw/excalidraw");
  const elements = convertToExcalidrawElements([
    ...scene.edges.map(({ points, lines }) => ({
      type: "arrow" as const,
      x: points[0].x,
      y: points[0].y,
      points: points.map(
        (p) => [p.x - points[0].x, p.y - points[0].y] as [number, number],
      ),
      strokeColor: "#779185",
      strokeWidth: 1,
      roughness: 0,
      ...(lines.length
        ? { label: { text: lines.join("\n"), fontSize: 12, fontFamily: 2 } }
        : {}),
    })),
    ...scene.nodes.map(({ x, y, width, height, color, lines, startMs }) => ({
      type: "rectangle" as const,
      x,
      y,
      width,
      height,
      roundness: { type: 3 as const },
      fillStyle: "solid" as const,
      backgroundColor: color[0],
      strokeColor: color[1],
      strokeWidth: 1,
      roughness: 0,
      label: {
        text: lines.join("\n") + (startMs == null ? "" : "\n" + time(startMs)),
        fontSize: 15,
        fontFamily: 2,
        strokeColor: color[2],
      },
    })),
  ]);
  const json = serializeAsJSON(
    elements,
    { viewBackgroundColor: "#ffffff" },
    {},
    "local",
  );
  downloadBlob(
    new Blob([json], { type: "application/json" }),
    "会议关系图.excalidraw",
  );
}

export function MeetingDiagram({ diagram, title, seek, seekLabel }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const scene = useMemo(() => {
    try {
      return diagramLayout(diagram);
    } catch {
      // Layout failures must never take down the transcript or player.
      return null;
    }
  }, [diagram]);
  if (!scene) return <p role="status">{title} 暂时无法绘制。</p>;
  function saveSvg() {
    const svg = surface.current
      ?.querySelector("svg")
      ?.cloneNode(true) as SVGSVGElement;
    if (!svg) return;
    for (const target of svg.querySelectorAll('[role="button"]')) {
      target.removeAttribute("role");
      target.removeAttribute("tabindex");
    }
    downloadBlob(
      new Blob([new XMLSerializer().serializeToString(svg)], {
        type: "image/svg+xml",
      }),
      "会议关系图.svg",
    );
  }
  return (
    <figure
      className="meeting-diagram"
      style={{ "--figure-width": scene.width + "px" } as CSSProperties}
    >
      <figcaption>
        <Network size={15} />
        <strong>{title}</strong>
        <button
          className="ghost small"
          onClick={() => {
            setExpanded(true);
            dialog.current?.showModal();
          }}
        >
          <Maximize2 size={13} /> 放大
        </button>
        <button className="ghost small" onClick={saveSvg} title="下载 SVG 图片">
          <Download size={13} /> SVG
        </button>
        <button
          className="ghost small"
          disabled={saving}
          title="下载可编辑的 Excalidraw 图稿"
          onClick={async () => {
            setSaving(true);
            setError(false);
            try {
              await exportScene(scene);
            } catch {
              setError(true);
            } finally {
              setSaving(false);
            }
          }}
        >
          {saving ? "导出中…" : "下载图稿"}
        </button>
      </figcaption>
      <div className="meeting-diagram-surface" ref={surface}>
        <Drawing
          scene={scene}
          title={title}
          seek={seek}
          seekLabel={seekLabel}
        />
      </div>
      {error && <p role="status">图稿导出失败，请重试或下载 SVG。</p>}
      <dialog
        ref={dialog}
        className="meeting-diagram-dialog"
        onClose={() => setExpanded(false)}
      >
        <header>
          <strong>{title}</strong>
          <button onClick={() => dialog.current?.close()}>关闭</button>
        </header>
        {expanded && (
          <Drawing
            scene={scene}
            title={title}
            seekLabel={seekLabel}
            seek={
              seek &&
              ((ms) => {
                dialog.current?.close();
                seek(ms);
              })
            }
          />
        )}
      </dialog>
    </figure>
  );
}
