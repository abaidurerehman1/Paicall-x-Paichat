import * as React from "react";
import * as ReactDOM from "react-dom";
import { createRoot } from "react-dom/client";
import * as TanStackReactQuery from "@tanstack/react-query";
import * as ReactI18next from "react-i18next";
import App from "./App";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import { installGlobalErrorReporting } from "./lib/error-reporting";
import "./index.css";
import "./i18n";

// Expose React globally for plugin bundles
(window as any).React = React;
(window as any).ReactDOM = ReactDOM;

// Expose TanStack Query globally for plugin bundles
(window as any).TanStackReactQuery = TanStackReactQuery;

// Expose react-i18next globally for plugin bundles
// This allows plugins to share the host app's i18n instance and translations
(window as any).__AGENTLABS_REACT_I18NEXT__ = ReactI18next;

// PLT-13: browser errors go to Admin → Monitoring; a render crash shows a reload screen, not a blank page.
installGlobalErrorReporting();
createRoot(document.getElementById("root")!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>,
);
