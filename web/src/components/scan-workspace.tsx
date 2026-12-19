"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import type { ApiError, CreateOrderRequest, Finding, Order } from "@/lib/contract";
import { KIND_INFO, parseFindings, SAMPLE_JSON } from "@/lib/findings";
import { FindingGroups, PowerTag } from "./finding-groups";

export function ScanWorkspace() {
  const [text, setText] = useState("");
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const result = text.trim() ? parseFindings(text) : null;
  const findings = result?.ok ? result.findings : [];

  async function loadFile(file: File | undefined) {
    if (file) setText(await file.text());
  }

  return (
    <div className="window overflow-hidden">
      <div className="grid gap-x-12 gap-y-10 p-5 sm:p-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div>
          <label htmlFor="scan-output" className="font-display text-2xl sm:text-3xl">
            Paste the scanner output
          </label>
          <p id="scan-help" className="mt-3 max-w-prose text-base text-muted">
            Paste only the JSON that keyguard printed, never a key. It is read in this browser and goes nowhere until you
            order a report.
          </p>
          <textarea
            id="scan-output"
            aria-describedby="scan-help"
            aria-invalid={result?.ok === false}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              setDragging(false);
              if (event.dataTransfer.files.length === 0) return;
              event.preventDefault();
              loadFile(event.dataTransfer.files[0]);
            }}
            placeholder="Paste JSON here, or drop a .json file"
            // Browser spell checkers may send text to a remote service.
            spellCheck={false}
            autoComplete="off"
            className={`mt-4 block h-80 w-full lg:h-104 resize-y rounded-lg border border-control bg-well p-4 font-mono text-base placeholder:text-muted ${
              dragging ? "outline-3" : ""
            }`}
          />
          <div className="mt-3 flex flex-wrap gap-3">
            <button type="button" className="button-secondary" onClick={() => setText(SAMPLE_JSON)}>
              Load sample
            </button>
            <button type="button" className="button-secondary" onClick={() => fileInput.current?.click()}>
              Choose file
            </button>
            {text && (
              <button type="button" className="button-secondary" onClick={() => setText("")}>
                Clear
              </button>
            )}
            <input
              ref={fileInput}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={(event) => {
                loadFile(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
          </div>
        </div>

        <section aria-labelledby="findings-title">
          <h2 id="findings-title" className="font-display text-2xl sm:text-3xl">
            Findings
          </h2>
          <div role="status" className="mt-3">
            {!result && <p className="text-base text-muted">Each leak will be listed here with its file and line.</p>}
            {result?.ok === false && (
              <div className="rounded-lg border-2 border-spend p-5">
                <p className="text-xl font-bold text-spend">Check the pasted text</p>
                <p className="mt-1">{result.error}</p>
                <p className="mt-2">Nothing was sent. If you pasted a real key, clear the field.</p>
              </div>
            )}
            {result?.ok && findings.length === 0 && (
              <div className="rounded-lg bg-well p-5">
                <p className="text-xl font-bold">No leaked keys found</p>
                <p className="mt-1">
                  The scanner found no Zcash keys in this code, so there is nothing to buy a report for.
                </p>
              </div>
            )}
            {findings.length > 0 && <p className="text-xl font-semibold">{summarize(findings)}</p>}
          </div>
          {!result && (
            <dl className="mt-6 max-w-prose divide-y divide-line border-y border-line">
              <div className="py-5">
                <dt className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xl font-bold">
                  Seed phrases and spending keys
                  <PowerTag power="spend" />
                </dt>
                <dd className="mt-2">Whoever finds one can take the funds. Move them to a new wallet first.</dd>
              </div>
              <div className="py-5">
                <dt className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xl font-bold">
                  Viewing keys
                  <PowerTag power="view" />
                </dt>
                <dd className="mt-2">Whoever finds one can read your payments, but cannot spend.</dd>
              </div>
            </dl>
          )}
          {text === SAMPLE_JSON && (
            <p className="text-base">
              <strong>This is sample data.</strong> The paths are made up.
            </p>
          )}
          {findings.length > 0 && (
            <div className="mt-5 border-t border-line pt-5">
              <FindingGroups findings={findings} />
            </div>
          )}
        </section>
      </div>
      {findings.length > 0 && <OrderReport findings={findings} />}
    </div>
  );
}

function summarize(findings: Finding[]) {
  const spend = findings.filter(({ kind }) => KIND_INFO[kind].power === "spend").length;
  const view = findings.length - spend;
  const parts = [spend && `${spend} can take funds`, view && `${view} can reveal payments`].filter(Boolean);
  return `${findings.length} found: ${parts.join(", ")}.`;
}

function OrderReport({ findings }: { findings: Finding[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");

  function order() {
    setError("");
    startTransition(async () => {
      try {
        const response = await fetch("/api/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ findings } satisfies CreateOrderRequest),
        });
        const body: Order | ApiError | null = await response.json().catch(() => null);
        if (response.ok && body && "id" in body) router.push(`/order/${encodeURIComponent(body.id)}`);
        else setError(body && "error" in body ? body.error : "The order could not be created. Try again in a moment.");
      } catch {
        setError("The server did not answer. Check your connection and try again.");
      }
    });
  }

  return (
    <div className="bg-action p-5 text-action-ink [--focus:var(--action-ink)] sm:p-8">
      <div className="flex flex-col gap-x-12 gap-y-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="font-display text-2xl sm:text-3xl">Get a report on these findings</h2>
          <p className="mt-3 max-w-[68ch]">
            An AI report on what to do about each leak, paid in ZEC. You see the price before you pay. We receive only
            the path, line, kind and severity of each finding, never the key.
          </p>
        </div>
        <button
          type="button"
          onClick={order}
          disabled={pending}
          className="min-h-14 shrink-0 rounded-lg bg-action-ink px-7 text-xl font-bold text-action hover:underline disabled:opacity-80"
        >
          {pending ? "Creating order…" : "Buy the report with ZEC"}
        </button>
      </div>
      <p role="alert" className="mt-3 font-bold empty:mt-0">
        {error}
      </p>
    </div>
  );
}
