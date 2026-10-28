# Themes

Opt-in design token sets, kept separate from the app's default theme
(`client/src/index.css`). Nothing in this directory is imported globally -
pull in a theme only where you're deliberately using it.

## vapi

Extracted from https://vapi.ai/ on 2026-08-12: dark, `#00cd8f` accent,
`avantt`/`seasonSans` headings/body (no font files available, so both fall
back to system stacks).

- `vapi.css` - CSS custom properties (`--vapi-*`), scoped under
  `.theme-vapi` / `[data-theme="vapi"]`. Import once, then apply the class
  to whatever container should use the theme:

  ```tsx
  import "@/styles/themes/vapi.css";

  <section className="theme-vapi" style={{ background: "var(--vapi-color-bg)" }}>
    ...
  </section>
  ```

- `vapi.tokens.ts` - the same values as plain TS constants, for JS-driven
  styling (chart series colors, inline styles, canvas/SVG). Keep it in sync
  with `vapi.css` by hand if either changes.
