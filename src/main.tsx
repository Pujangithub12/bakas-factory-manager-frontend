import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "./index.css";
import App from "./App";
import { AuthProvider } from "./lib/auth";
import { DataProvider } from "./lib/data";

// After a new deploy, a tab opened earlier still asks for the old code files (e.g. the Excel library, loaded only on
// Download), which no longer exist. Reload once to get the new version instead of failing. The flag stops a loop.
window.addEventListener("vite:preloadError", (e) => {
  const key = "bakas-reloaded-for-new-version";
  if (sessionStorage.getItem(key)) return;
  sessionStorage.setItem(key, "1");
  e.preventDefault();
  window.location.reload();
});
window.addEventListener("load", () => setTimeout(() => sessionStorage.removeItem("bakas-reloaded-for-new-version"), 10_000));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <DataProvider>
          <App />
        </DataProvider>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);
