import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import type { Economics as Numbers, TopUpStatus } from "@/lib/economics";
import { logError } from "@/lib/server/http";
import { getServices } from "@/lib/server/index";

const STATUS: Record<TopUpStatus, string> = {
  unknown: "Waiting for the wallet",
  sent: "Sent, confirming",
  confirmed: "Confirmed",
  failed: "Failed, no ZEC spent",
};

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 4 });
const utc = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

export function Economics() {
  return (
    <Suspense fallback={<Layout title="How this site pays for its AI">Loading the numbers.</Layout>}>
      <LiveEconomics />
    </Suspense>
  );
}

async function LiveEconomics() {
  await connection();
  const numbers = await readNumbers();
  if (!numbers) return null;

  const { demo, autoTopUp, reportsSold, topUps } = numbers;
  const paysItself = autoTopUp && topUps.some(({ status }) => status === "confirmed");
  return (
    <Layout
      title={paysItself ? "This site pays for its own AI" : "This site is built to pay for its own AI"}
      note={
        <>
          {!autoTopUp && <p className="mt-4 font-bold">Automatic top-up is switched off right now.</p>}
          {demo && (
            <p className="mt-5 rounded-lg bg-action px-5 py-3 text-action-ink">
              <strong>Demo mode.</strong> These numbers are simulated. No ZEC moves and no AI is paid.
            </p>
          )}
        </>
      }
    >
      {reportsSold > 0 ? (
        <Ledger numbers={numbers} />
      ) : (
        <>
          <p className="text-xl font-bold">No reports sold yet</p>
          <p className="mt-1">Sales, AI costs and top-ups appear here after the first paid report.</p>
        </>
      )}
    </Layout>
  );
}

async function readNumbers(): Promise<Numbers | null> {
  try {
    return await getServices().economics.get();
  } catch (error) {
    logError("the home page has no numbers", error);
    return null;
  }
}

function Layout({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section
      aria-labelledby="economics-title"
      className="container-page mt-12 grid items-start gap-x-12 gap-y-6 lg:mt-16 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]"
    >
      <div>
        <h2 id="economics-title" className="font-display text-2xl sm:text-3xl">
          {title}
        </h2>
        <p className="mt-3 max-w-prose">
          Customers pay for reports in ZEC. When the AI credits run low, the site sends part of that ZEC to Overpay and
          gets new credits, with no person involved.
        </p>
        {note}
      </div>
      <div className="window p-5 sm:p-8">{children}</div>
    </section>
  );
}

function Ledger({ numbers: { reportsSold, earnedZec, aiSpentCents, creditsCents, topUps } }: { numbers: Numbers }) {
  const rows = [
    ["Reports sold", reportsSold],
    ["Earned", `${earnedZec} ZEC`],
    ["Spent on AI", usd.format(aiSpentCents / 100)],
    ["AI credits left", creditsCents === null ? "Not known right now" : usd.format(creditsCents / 100)],
  ];
  return (
    <>
      <dl className="divide-y divide-line">
        {rows.map(([name, value]) => (
          <div key={name} className="flex flex-wrap items-baseline justify-between gap-x-4 py-3 first:pt-0">
            <dt>{name}</dt>
            <dd className="text-xl font-bold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="border-t border-line pt-5">
        <h3 className="text-xl font-bold">Latest top-ups</h3>
        {topUps.length === 0 && <p className="mt-1 text-base text-muted">None yet.</p>}
        <ul className="mt-2">
          {topUps.map(({ time, amountZec, status, txid }) => (
            <li key={time} className="py-2">
              <div className="flex flex-wrap justify-between gap-x-4">
                <span>
                  <strong>{amountZec} ZEC</strong>, <time dateTime={time}>{utc.format(new Date(time))} UTC</time>
                </span>
                <span className="font-semibold">{STATUS[status]}</span>
              </div>
              {txid && <p className="mt-1 font-mono text-base break-all text-muted">{txid}</p>}
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
