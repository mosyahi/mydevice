import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import App from "./App";
import { WidgetHud } from "./components/WidgetHud";
import "./index.css";

function isWidgetWindow(): boolean {
  if ((window as unknown as { __MYDEVICE_WIDGET__?: boolean }).__MYDEVICE_WIDGET__) {
    return true;
  }
  try {
    return getCurrentWebviewWindow().label === "widget";
  } catch {
    return window.location.hash === "#widget";
  }
}

const widgetMode = isWidgetWindow();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>{widgetMode ? <WidgetHud /> : <App />}</React.StrictMode>
);
