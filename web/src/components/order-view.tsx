"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState } from "react";
import type { Order, OrderStatus } from "@/lib/contract";
import { formatZec, parseZec } from "@/lib/server/zec";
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

function statusText({ status, confirmations, requiredConfirmations, receivedZec }: Order) {
  return {
    awaiting_payment: receivedZec ? "A part of your payment arrived." : "Waiting for your payment.",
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
      <div role="alert" className="window p-6 sm:p-10">
        <h1 className="font-display text-3xl sm:text-5xl">No order at this address</h1>
        <p className="mt-4 max-w-prose">
          Check the link, or{" "}
          <Link href="/" className="font-semibold underline">
            go back to the home page
          </Link>{" "}
          and order a new report.
        </p>
      </div>
    );
  }

  return (
    <>
      {order?.demo && (
        <p className="mb-8 rounded-lg bg-action px-5 py-3 text-action-ink">
          <strong>Demo mode.</strong> The payment and the report are simulated. Do not send real ZEC.
        </p>
      )}
      <div className="grid items-end gap-x-12 gap-y-6 lg:grid-cols-2">
        <div>
          <h1 className="font-display text-3xl sm:text-5xl">Your report order</h1>
          <div role="status" className="mt-3 text-xl font-semibold">
            <p>{order ? statusText(order) : "Loading the order."}</p>
            {problem === "offline" && <p className="font-bold">The server is not answering. Still trying.</p>}
          </div>
        </div>
        {order && order.status !== "failed" && <Steps current={STEP_OF[order.status]} />}
      </div>
      {order && (
        <>
          <OrderStage order={order} />
          <details className="mt-6">
            <summary className="min-h-11 py-2 font-semibold">
              {order.findings.length === 1 ? "1 finding" : `${order.findings.length} findings`} in this order
            </summary>
            <div className="window mt-2 p-5 sm:p-8">
              <FindingGroups findings={order.findings} />
            </div>
          </details>
        </>
      )}
    </>
  );
}

function OrderStage({ order }: { order: Order }) {
  switch (order.status) {
    case "awaiting_payment":
      return <Payment order={order} />;
    case "confirming":
    case "generating":
      return (
        <div className="relative mt-8 grid h-96 place-items-center overflow-hidden rounded-[0.875rem]">
          <div aria-hidden className="tint absolute inset-0" />
          <p className="window relative px-6 py-4 text-xl font-semibold">The report opens here.</p>
        </div>
      );
    case "failed":
      return (
        <div className="window mt-8 p-6 sm:p-10">
          <p className="max-w-prose">If you already paid, keep the order ID, it identifies your payment:</p>
          <p className="mt-3 mb-5 font-mono font-semibold wrap-anywhere">{order.id}</p>
          <CopyButton text={order.id} label="Copy order ID" />
        </div>
      );
    case "ready":
      return (
        order.report && (
          <section
            aria-label="Report"
            className="window relative mt-8 grid gap-x-16 gap-y-8 overflow-clip p-5 sm:p-10 lg:grid-cols-[minmax(0,70ch)_minmax(0,1fr)]"
          >
            <Report markdown={order.report} />
            <div className="lg:sticky lg:top-8 lg:self-start">
              <CopyButton text={order.report} label="Copy as Markdown" />
              <p className="mt-4 text-base text-muted">Keep the link to this page: it is the way back to your report.</p>
            </div>
            <div aria-hidden className="uncover pointer-events-none absolute inset-0 bg-sheet text-sheet-ink">
              <div className="tint absolute inset-0" />
            </div>
          </section>
        )
      );
  }
}

function Steps({ current }: { current: number }) {
  return (
    <ol className="grid grid-cols-3 gap-3">
      {STEPS.map((step, index) => (
        <li key={step} aria-current={index === current ? "step" : undefined} className={index === current ? "font-bold" : ""}>
          {step}
          {index < current && <span className="sr-only"> done</span>}
          <div aria-hidden className="mt-2 h-7 overflow-hidden rounded-md border-2 border-current">
            {index < current && <div className="h-full bg-current" />}
            {index === current && <div className="drift tint h-full" />}
          </div>
        </li>
      ))}
    </ol>
  );
}

function missingZec({ amountZec, receivedZec = "0" }: Order) {
  return formatZec((parseZec(amountZec) ?? 0) - (parseZec(receivedZec) ?? 0));
}

function Payment({ order }: { order: Order }) {
  return (
    <section
      aria-labelledby="pay-title"
      className="window mt-8 grid items-center gap-x-12 gap-y-8 p-5 sm:p-8 md:grid-cols-[auto_minmax(0,1fr)]"
    >
      {/* Always dark on white: many wallet cameras cannot read an inverted code. */}
      <QRCodeSVG
        value={order.paymentUri}
        size={384}
        marginSize={4}
        title="Payment QR code for a Zcash wallet"
        className="h-auto w-full max-w-96 justify-self-center rounded-lg md:w-72 lg:w-96"
      />
      <div>
        <h2 id="pay-title" className="font-display text-3xl sm:text-5xl">
          Send {missingZec(order)} ZEC{order.receivedZec && " more"}
        </h2>
        {order.receivedZec && (
          <p className="mt-3 max-w-prose font-bold">
            We received {order.receivedZec} of {order.amountZec} ZEC. Send the rest to the same address.
          </p>
        )}
        <p className="mt-3 max-w-prose">Scan the code with a Zcash wallet, or copy the address and send the exact amount.</p>
        <p className="mt-5 rounded-lg bg-well p-4 font-mono text-base break-all">{order.address}</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <a href={order.paymentUri} className="button-primary inline-flex items-center">
            Open in wallet
          </a>
          <CopyButton text={order.address} label="Copy address" />
        </div>
        <p className="mt-5 max-w-prose text-base text-muted">
          This page updates by itself. Keep its link: it is the way back to your report.
        </p>
      </div>
    </section>
  );
}
