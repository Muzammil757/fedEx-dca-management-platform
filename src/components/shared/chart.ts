// Recharts styling in the "Private Bank" palette (docs/design/DESIGN.md).
import type { CSSProperties } from "react";

export const CHART = {
  gold: "#B08A3E",
  green: "#1F6B47",
  deepGreen: "#1F4D3E",
  sage: "#9DB5AA",
  brick: "#9A3324",
  amber: "#8A6418",
  grid: "#EFE9DC",
  tick: "#6E6A5E",
} as const;

// Series colours in order, for charts with several categories.
export const SERIES = [CHART.deepGreen, CHART.gold, CHART.green, CHART.sage, CHART.brick, CHART.amber];

export const axisTick = { fontSize: 11, fill: CHART.tick, fontFamily: "var(--font-sans)" };

export const gridProps = { stroke: CHART.grid, vertical: false } as const;

export const tooltipStyle: CSSProperties = {
  background: "#FFFDF8",
  border: "1px solid #E6DFCF",
  borderRadius: 8,
  boxShadow: "0 8px 24px rgba(15, 42, 34, 0.12)",
  fontSize: 13,
  color: "#14261F",
};

export const tooltipProps = {
  contentStyle: tooltipStyle,
  labelStyle: { color: "#6E6A5E", fontSize: 12, marginBottom: 2 },
  itemStyle: { color: "#14261F", padding: 0 },
  cursor: { fill: "rgba(176, 138, 62, 0.08)", stroke: CHART.grid },
};

export const legendProps = {
  iconType: "plainline" as const,
  iconSize: 14,
  wrapperStyle: { fontSize: 13, color: CHART.tick, fontFamily: "var(--font-sans)" },
};
