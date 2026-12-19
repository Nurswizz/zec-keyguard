"use client";

import { useState } from "react";

export function CopyButton({ text, label, className = "" }: { text: string; label: string; className?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 2000);
  }

  return (
    <button
      type="button"
      onClick={copy}
      className={`min-h-11 shrink-0 rounded-md border border-current px-4 font-semibold ${className}`}
    >
      <span aria-live="polite">{{ idle: label, copied: "Copied", failed: "Select it and copy" }[state]}</span>
    </button>
  );
}
