"use client";

import { useEffect } from "react";

/**
 * Puts the workspace's own picture on the browser tab. Workspace pages stream
 * in after the page's head has gone out, so an icon tag in them can arrive
 * too late for the browser to use. This sets it in the head once the page is
 * in the browser, and puts the app's own icon back on the way out.
 */
export function TabIcon({ href }: { href: string }) {
  useEffect(() => {
    const links = [...document.head.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')];
    const before = links.map((link) => link.getAttribute("href"));
    let added: HTMLLinkElement | null = null;
    if (links.length === 0) {
      added = document.createElement("link");
      added.rel = "icon";
      document.head.appendChild(added);
      links.push(added);
    }
    for (const link of links) {
      link.removeAttribute("type");
      link.removeAttribute("sizes");
      link.href = href;
    }
    return () => {
      if (added) added.remove();
      links.forEach((link, i) => {
        const was = before[i];
        if (link !== added && was) link.setAttribute("href", was);
      });
    };
  }, [href]);
  return null;
}
