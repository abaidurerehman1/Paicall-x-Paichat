/**
 * One look for Recharts tooltips, readable in light and dark mode. Recharts writes tooltip text in
 * black unless told otherwise, which disappears on the dark card background.
 *
 *   <Tooltip {...chartTooltip} />        line / area / bar: series keep their own colour
 *   <Tooltip {...pieChartTooltip} />     pie: the slice name and value in the normal text colour
 */
import type { CSSProperties } from "react";

const contentStyle: CSSProperties = {
  backgroundColor: "hsl(var(--card))",
  border: "1px solid hsl(var(--border))",
  borderRadius: "8px",
  color: "hsl(var(--foreground))",
  fontSize: "12px",
  boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1)",
};
const labelStyle: CSSProperties = { color: "hsl(var(--foreground))" };

export const chartTooltip = { contentStyle, labelStyle };
export const pieChartTooltip = { contentStyle, labelStyle, itemStyle: { color: "hsl(var(--foreground))" } as CSSProperties };
