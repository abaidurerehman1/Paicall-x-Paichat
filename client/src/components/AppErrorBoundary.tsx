import { Component, type ErrorInfo, type ReactNode } from "react";
import { reportClientError } from "@/lib/error-reporting";

/**
 * PLT-13: the last line of defence for rendering errors. Without it a crash in any component leaves
 * a blank page; with it the user gets a way back and the error reaches Admin → Monitoring.
 * Deliberately plain (no UI library, no translations): it must render even when those are broken.
 */
export class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportClientError({ kind: "react", message: error.message, stack: error.stack, componentStack: info.componentStack });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, fontFamily: "system-ui, sans-serif" }}>
        <div style={{ maxWidth: 420, textAlign: "center" }}>
          <h1 style={{ fontSize: 22, fontWeight: 600, marginBottom: 8 }}>Something went wrong</h1>
          <p style={{ color: "#64748b", marginBottom: 20 }}>
            This page hit an unexpected error. It has been reported. Reloading usually fixes it.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{ padding: "10px 18px", borderRadius: 8, border: "none", background: "#2563eb", color: "#fff", fontSize: 15, cursor: "pointer" }}
            data-testid="button-error-reload"
          >
            Reload page
          </button>
        </div>
      </div>
    );
  }
}
