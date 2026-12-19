const SENT_FIELDS = [
  ["path", "examples/restore-wallet.ts"],
  ["line", "12"],
  ["kind", "seed_phrase"],
  ["severity", "critical"],
];

export function RedactionFigure() {
  return (
    <figure className="overflow-hidden rounded-lg bg-surface text-ink">
      <figcaption className="sr-only">
        An example: the seed phrase in the file stays on your machine, only its path, line, kind and severity are sent.
      </figcaption>
      <div aria-hidden>
        <div className="px-5 py-5 sm:px-6">
          <p className="font-semibold">Stays on your machine</p>
          <p className="mt-3 flex items-center gap-3 overflow-hidden font-mono whitespace-nowrap">
            <span className="text-muted">12</span>
            <span>seed =</span>
            <span className="relative min-w-0 flex-1 overflow-hidden">
              abandon abandon abandon abandon abandon abandon
              <span className="redaction absolute inset-0 bg-ink" />
            </span>
          </p>
        </div>
        <div className="border-t border-line bg-bg px-5 py-5 sm:px-6">
          <p className="font-semibold">Sent when you order a report</p>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 font-mono">
            {SENT_FIELDS.map(([name, value]) => (
              <div key={name} className="contents">
                <dt className="text-muted">{name}</dt>
                <dd className="wrap-anywhere">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </figure>
  );
}
