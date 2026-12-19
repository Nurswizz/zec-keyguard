import type { Finding } from "@/lib/contract";
import { groupByKind, KIND_INFO } from "@/lib/findings";

export function PowerTag({ power }: { power: "spend" | "view" }) {
  return power === "spend" ? (
    <span className="inline-block rounded-md border-2 border-spend bg-spend px-2.5 font-bold text-window">
      Can take funds
    </span>
  ) : (
    <span className="inline-block rounded-md border-2 border-view px-2.5 font-bold text-view">Reveals payments</span>
  );
}

export function FindingGroups({ findings }: { findings: Finding[] }) {
  return (
    <ul className="divide-y divide-line">
      {groupByKind(findings).map(({ kind, findings }) => {
        const { label, power, risk } = KIND_INFO[kind];
        return (
          <li key={kind} className="py-5 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <h3 className="text-xl font-bold">{label}</h3>
              <PowerTag power={power} />
            </div>
            <p className="mt-1 max-w-prose text-base text-muted">{risk}</p>
            <ul className="mt-2">
              {findings.map(({ path, line, severity }, index) => (
                <li key={index} className="flex gap-x-4 py-1 max-sm:flex-col sm:items-center">
                  <code className="min-w-0 font-mono text-base font-medium wrap-anywhere">
                    {path}:{line}
                  </code>
                  {/* Stands for the key itself, which the scanner never prints. */}
                  <span
                    aria-hidden
                    className={`tint hidden h-6 min-w-0 flex-1 sm:block ${power === "spend" ? "text-spend" : "text-view"}`}
                  />
                  <span className="shrink-0 capitalize sm:ml-auto">{severity}</span>
                </li>
              ))}
            </ul>
          </li>
        );
      })}
    </ul>
  );
}
