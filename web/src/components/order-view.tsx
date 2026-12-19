"use client";

import { useParams } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState } from "react";
import type { Order, OrderStatus } from "@/lib/contract";
import { CopyButton } from "./copy-button";
import { FindingGroups } from "./finding-groups";
import { Report } from "./report";

const POLL_MS = 3000;
const STEPS = ["Payment", "Confirming", "Report"];
const STEP_OF: Record<OrderStatus, number> = {
  awaiting_payment: 0,
  confirming: 1,
  generating: 2,
  ready: 3,
  failed: -1,
};

function statusText({ status, confirmations, requiredConfirmations }: Order) {
  return {
    awaiting_payment: "Waiting for your payment.",
    confirming: `Payment seen: ${confirmations} of ${requiredConfirmations} confirmations.`,
    generating: "Payment confirmed. Writing the report.",
    ready: "Your report is ready.",
    failed: "This order could not be completed.",
  }[status];
}

/** Polls the order until it reaches an end state. Pauses while the tab is hidden. */
function useOrder(id: string) {
  const [order, setOrder] = useState<Order | null>(null);
  const [problem, setProblem] = useState<"missing" | "offline" | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let busy = false;
    let done = false;

    async function poll() {
      if (busy || done || document.hidden) return;
      busy = true;
      try {
        const response = await fetch(`/api/orders/${encodeURIComponent(id)}`, {
          cache: "no-store",
          signal: abort.signal,
        });
        if (response.status === 404) {
          done = true;
          setProblem("missing");
        } else if (!response.ok) {
          setProblem("offline");
        } else {
          const next: Order = await response.json();
          done = next.status === "ready" || next.status === "failed";
          setOrder(next);
          setProblem(null);
        }
      } catch {
        if (abort.signal.aborted) return;
        setProblem("offline");
      } finally {
        busy = false;
      }
      clearTimeout(timer);
      if (!done) timer = setTimeout(poll, POLL_MS);
    }

    poll();
    document.addEventListener("visibilitychange", poll);
    return () => {
      abort.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [id]);

  return { order, problem };
}

export function OrderView() {
  const { id } = useParams<{ id: string }>();
  const { order, problem } = useOrder(id);

  if (problem === "missing") {
    return (
      <div role="alert">
        <h1 className="text-3xl font-bold">No order at this address</h1>
        <p className="mt-2">Check the link, or go back to the home page and order a new report.</p>
      </div>
    );
  }

  return (
    <>
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Your report order</h1>
      {order?.demo && (
        <p className="mt-5 rounded-lg bg-notice p-4">
          <strong>Demo mode.</strong> The payment and the report are simulated. Do not send real ZEC.
        </p>
      )}
      <div role="status" className="mt-6 text-xl font-semibold">
        <p>{order ? statusText(order) : "Loading the order."}</p>
        {problem === "offline" && <p className="text-spend">The server is not answering. Still trying.</p>}
      </div>
      {order && (
        <>
          {order.status !== "failed" && <Steps current={STEP_OF[order.status]} />}
          {order.status === "awaiting_payment" && <Payment order={order} />}
          {order.status === "failed" && (
            <p className="mt-3 max-w-prose">
              If you already paid, keep the order ID, it identifies your payment:{" "}
              <code className="font-mono wrap-anywhere">{order.id}</code>
            </p>
          )}
          {order.report && (
            <section aria-label="Report" className="mt-8 rounded-lg bg-surface p-5 sm:p-8">
              <Report markdown={order.report} />
              <CopyButton text={order.report} label="Copy as Markdown" className="mt-8 text-accent" />
            </section>
          )}
          <details className="mt-8">
            <summary className="min-h-11 py-2 font-semibold">
              {order.findings.length === 1 ? "1 finding" : `${order.findings.length} findings`} in this order
            </summary>
            <div className="mt-2 rounded-lg bg-surface p-5 sm:p-6">
              <FindingGroups findings={order.findings} />
            </div>
          </details>
        </>
      )}
    </>
  );
}

function Steps({ current }: { current: number }) {
  return (
    <ol className="mt-6 grid grid-cols-3 gap-2">
      {STEPS.map((step, index) => (
        <li
          key={step}
          aria-current={index === current ? "step" : undefined}
          className={`border-t-4 pt-2 ${index <= current ? "border-accent" : "border-line"} ${
            index === current ? "font-bold" : "text-muted"
          }`}
        >
          {step}
          {index < current && <span className="sr-only"> done</span>}
        </li>
      ))}
    </ol>
  );
}

function Payment({ order }: { order: Order }) {
  return (
    <section
      aria-labelledby="pay-title"
      className="mt-8 grid items-start gap-8 rounded-lg bg-surface p-5 sm:p-8 md:grid-cols-[auto_minmax(0,1fr)]"
    >
      {/* Always dark on white: many wallet cameras cannot read an inverted code. */}
      <QRCodeSVG
        value={order.paymentUri}
        size={288}
        marginSize={4}
        title="Payment QR code for a Zcash wallet"
        className="h-auto w-full max-w-72 justify-self-center rounded-md"
      />
      <div>
        <h2 id="pay-title" className="text-3xl font-bold">
          Send {order.amountZec} ZEC
        </h2>
        <p className="mt-2">Scan the code with a Zcash wallet, or copy the address and send the exact amount.</p>
        <a
          href={order.paymentUri}
          className="mt-5 inline-flex min-h-12 w-full items-center justify-center rounded-md bg-gold px-6 text-lg font-bold text-gold-ink hover:bg-gold-hover sm:w-auto"
        >
          Open in wallet
        </a>
        <h3 className="mt-6 font-bold">Address</h3>
        <p className="mt-1 rounded-md bg-bg p-3 font-mono break-all">{order.address}</p>
        <CopyButton text={order.address} label="Copy address" className="mt-3 text-accent" />
        <p className="mt-6 max-w-prose text-muted">
          This page updates by itself. Keep its link: it is the way back to your report.
        </p>
      </div>
    </section>
  );
}
