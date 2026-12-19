import type { Finding } from "@/lib/contract";
import { groupByKind, KIND_INFO } from "@/lib/findings";

export function FindingGroups({ findings }: { findings: Finding[] }) {
  return (
    <ul className="divide-y divide-line">
      {groupByKind(findings).map(({ kind, findings }) => {
        const { label, power, risk } = KIND_INFO[kind];
        return (
          <li key={kind} className="py-5 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4">
              <h3 className="text-lg font-bold">{label}</h3>
              <p className={`font-semibold ${power === "spend" ? "text-spend" : "text-view"}`}>
                {power === "spend" ? "Can take funds" : "Reveals payments"}
              </p>
            </div>
            <p className="max-w-prose text-muted">{risk}</p>
            <ul className="mt-3 space-y-1">
              {findings.map(({ path, line, severity }, index) => (
                <li key={index} className="flex items-baseline justify-between gap-4 rounded bg-bg px-3 py-2">
                  <code className="min-w-0 font-mono wrap-anywhere">
                    {path}:{line}
                  </code>
                  <span className="shrink-0 capitalize">{severity}</span>
                </li>
              ))}
            </ul>
          </li>
        );
      })}
    </ul>
  );
}
