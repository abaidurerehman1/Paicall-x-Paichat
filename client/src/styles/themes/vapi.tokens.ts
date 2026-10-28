/**
 * TS mirror of vapi.css - use when a token is needed in JS (chart colors,
 * inline styles, canvas/SVG rendering) rather than plain CSS.
 * Keep in sync with vapi.css by hand; there is no build step generating one
 * from the other.
 */

export const vapiColors = {
  bg: "#0e0e13",
  bgSecondary: "#1f1f23",
  text: "#fffaea",
  textSecondary: "#999999",
  border: "#fbfbfb",
  primary: "#00cd8f",
} as const;

export const vapiPalette = {
  1: "#fbfbfb",
  2: "#1f1f23",
  3: "#000000",
  4: "#efebdd",
  5: "#00cd8f",
  6: "#9acdbf",
} as const;

/** No font files were extracted - both fall back to a system stack. */
export const vapiFonts = {
  heading: `"avantt", Georgia, serif`,
  body: `"seasonSans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`,
  code: `"seasonSans", ui-monospace, "SFMono-Regular", monospace`,
} as const;

export const vapiTypeScale = {
  display: "80px",
  h1: "58px",
  h2: "40px",
  h3: "20px",
  h4: "18px",
  bodyL: "16px",
  body: "15px",
  small: "14px",
  xs: "12px",
  caption: "10px",
} as const;

export const vapiSpacing = {
  1: "4px",
  2: "8px",
  3: "10px",
  4: "16px",
  5: "32px",
  6: "60px",
  7: "80px",
  8: "96px",
} as const;

export const vapiRadius = {
  subtle: "1px",
  subtleMd: "4px",
  button: "8px",
  buttonLg: "12px",
  card: "24px",
  cardPill: "50px",
} as const;

export const vapiShadow = {
  low: "0 0 2px 2px rgb(204 204 204 / 1)",
} as const;

export const vapiBreakpoints = {
  mobile: 640,
  tablet: 1024,
  desktop: 1440,
} as const;
