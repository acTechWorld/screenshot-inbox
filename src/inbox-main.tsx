import { StrictMode } from "react";
import ReactDOM from "react-dom/client";
import ScreenshotInbox from "./inbox/ScreenshotInbox";
import "./inbox.css";
import "./theme.css";

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => void navigator.serviceWorker.register(new URL("inbox-sw.js", window.location.href)));
}

ReactDOM.createRoot(document.getElementById("inbox-root")!).render(
  <StrictMode><ScreenshotInbox /></StrictMode>,
);
