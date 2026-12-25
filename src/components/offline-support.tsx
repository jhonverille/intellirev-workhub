"use client";

import { useEffect } from "react";

/** Keeps a copy of the app's pages in the browser, so that it opens without a connection. */
export function OfflineSupport() {
  useEffect(() => {
    // Written by scripts/build-offline-worker.mjs, so there is none in development.
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/offline-worker.js").catch((error) => {
      console.warn("[WorkHub] The app will not open offline in this browser:", error);
    });
  }, []);

  return null;
}
