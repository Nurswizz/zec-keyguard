"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import type { ApiError, CreateOrderRequest, Finding, Order } from "@/lib/contract";
import { KIND_INFO, parseFindings, SAMPLE_JSON } from "@/lib/findings";
import { FindingGroups } from "./finding-groups";

const secondaryButton = "min-h-11 rounded-md border border-control px-4 font-semibold hover:border-accent hover:text-accent";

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
    <div className="grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div>
        <label htmlFor="scan-output" className="text-2xl font-bold">
          Paste the scanner output
        </label>
        <p id="scan-help" className="mt-2 max-w-prose text-muted">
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
          className={`mt-4 block h-72 w-full resize-y rounded-lg border bg-surface p-4 font-mono placeholder:text-muted ${
            dragging ? "border-accent outline-2 outline-accent" : "border-control"
          }`}
        />
        <div className="mt-3 flex flex-wrap gap-3">
          <button type="button" className={secondaryButton} onClick={() => setText(SAMPLE_JSON)}>
            Load sample
          </button>
          <button type="button" className={secondaryButton} onClick={() => fileInput.current?.click()}>
            Choose file
          </button>
          {text && (
            <button type="button" className={secondaryButton} onClick={() => setText("")}>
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
        <h2 id="findings-title" className="text-2xl font-bold">
          Findings
        </h2>
        <div role="status" className="mt-2">
          {!result && <p className="text-muted">Each leak will be listed here with its file and line.</p>}
          {result?.ok === false && (
            <div className="rounded-lg bg-notice p-4">
              <p className="font-bold">Check the pasted text</p>
              <p>{result.error}</p>
              <p className="mt-2">Nothing was sent. If you pasted a real key, clear the field.</p>
            </div>
          )}
          {result?.ok && findings.length === 0 && (
            <div className="rounded-lg bg-surface p-5">
              <p className="text-lg font-bold text-accent">No leaked keys found</p>
              <p>The scanner found no Zcash keys in this code, so there is nothing to buy a report for.</p>
            </div>
          )}
          {findings.length > 0 && <p className="text-muted">{summarize(findings)}</p>}
        </div>
        {!result && (
          <dl className="mt-6 max-w-prose divide-y divide-line border-y border-line">
            <div className="py-5">
              <dt className="text-lg font-bold text-spend">Seed phrases and spending keys</dt>
              <dd className="mt-1">Whoever finds one can take the funds. Move them to a new wallet first.</dd>
            </div>
            <div className="py-5">
              <dt className="text-lg font-bold text-view">Viewing keys</dt>
              <dd className="mt-1">Whoever finds one can read your payments, but cannot spend.</dd>
            </div>
          </dl>
        )}
        {text === SAMPLE_JSON && (
          <p className="mt-2">
            <strong>This is sample data.</strong> The paths are made up.
          </p>
        )}
        {findings.length > 0 && (
          <>
            <div className="mt-5 rounded-lg bg-surface p-5 sm:p-6">
              <FindingGroups findings={findings} />
            </div>
            <OrderReport findings={findings} />
          </>
        )}
      </section>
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
    <div className="mt-8">
      <h2 className="text-2xl font-bold">Get a report on these findings</h2>
      <p className="mt-2 max-w-prose">
        An AI report on what to do about each leak, paid in ZEC. You see the price before you pay. We receive only the
        path, line, kind and severity of each finding, never the key.
      </p>
      <button
        type="button"
        onClick={order}
        disabled={pending}
        className="mt-4 min-h-12 w-full rounded-md bg-gold px-6 text-lg font-bold text-gold-ink hover:bg-gold-hover disabled:opacity-70 sm:w-auto"
      >
        {pending ? "Creating order…" : "Buy the report with ZEC"}
      </button>
      <p role="alert" className="mt-3 font-semibold text-spend">
        {error}
      </p>
    </div>
  );
}
