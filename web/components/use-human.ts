"use client";

import { useRef } from "react";
import type { HumanAction } from "@/lib/turnstile";

type Widget = {
  render: (box: HTMLElement, options: Record<string, unknown>) => string | undefined;
  remove: (id: string) => void;
};
declare global {
  interface Window {
    turnstile?: Widget;
  }
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const TIMEOUT = 30_000;

let loading: Promise<Widget> | undefined;

/** Cloudflare's script, only once somebody starts to fill in a form that needs it. */
function load(): Promise<Widget> {
  loading ??= new Promise<Widget>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT;
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error()));
    script.onerror = () => {
      script.remove();
      reject(new Error("Turnstile did not load"));
    };
    document.head.append(script);
  }).catch((error) => {
    loading = undefined; // The next attempt loads it again.
    throw error;
  });
  return loading;
}

/**
 * Put `box` on an empty element in the form: most people never see anything there,
 * some get a box to tick. `check` gives a new token each time, because each one works
 * once, or nothing if the check failed.
 */
export function useHuman(siteKey: string | undefined, action: HumanAction) {
  const box = useRef<HTMLDivElement>(null);

  function prepare() {
    if (siteKey) load().catch(() => {});
  }

  async function check(): Promise<string | undefined> {
    if (!siteKey) return undefined;
    const widget = await load().catch(() => undefined);
    const place = box.current;
    if (!widget || !place) return undefined;
    let id: string | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await new Promise<string | undefined>((resolve) => {
        const fail = () => {
          resolve(undefined);
          return true; // Handled here.
        };
        timer = setTimeout(fail, TIMEOUT);
        id = widget.render(place, {
          sitekey: siteKey,
          action,
          appearance: "interaction-only",
          language: "en",
          theme: "light",
          callback: resolve,
          "error-callback": fail,
          "timeout-callback": fail,
          "unsupported-callback": fail,
          // A person ticking the box may take as long as they like.
          "before-interactive-callback": () => clearTimeout(timer),
        });
      });
    } finally {
      clearTimeout(timer);
      if (id) widget.remove(id);
    }
  }

  return { box, prepare, check };
}
