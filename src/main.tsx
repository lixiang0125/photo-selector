import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";

// The desktop WebView can focus the first button before any user input.
function enableKeyboardFocus(event: KeyboardEvent) {
  if (event.key !== "Tab") return;
  document.documentElement.classList.add("keyboard-navigation");
  window.removeEventListener("keydown", enableKeyboardFocus, true);
}
window.addEventListener("keydown", enableKeyboardFocus, true);

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
