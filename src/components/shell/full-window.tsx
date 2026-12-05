"use client";

import { useEffect } from "react";

/**
 * Marks the workspace's page column as holding a full-window page (the help
 * desk, Messages), so the column fits the screen and the page's own panes
 * scroll. Set while the page is on screen and taken off when it leaves, so a
 * page kept hidden for a quick "back" never holds the next page to the
 * screen's height.
 */
export function FullWindow() {
  useEffect(() => {
    const column = document.getElementById("workspace-column");
    if (!column) return;
    column.setAttribute("data-full-window", "");
    return () => column.removeAttribute("data-full-window");
  }, []);
  return null;
}
