import type { ReactNode } from "react";

function Hole({ name, value }: { name: string; value: string }) {
  return (
    <span className="window relative z-10 inline-flex items-baseline gap-2 px-3 py-1.5">
      <span className="font-sans text-base text-muted">{name}</span>
      <span className="font-semibold">{value}</span>
    </span>
  );
}

function Line({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <p className={`flex min-h-12 items-center gap-3 whitespace-pre ${className}`}>{children}</p>;
}

/** A sheet slides over the code and leaves holes only where the four sent fields are. */
export function MaskFigure() {
  return (
    <figure className="mt-8">
      <div aria-hidden className="relative overflow-hidden rounded-[0.875rem] bg-window px-4 py-3 text-ink sm:px-6">
        <div className="font-mono text-[clamp(0.75rem,3.7vw,0.875rem)] sm:text-[clamp(0.875rem,1.5vw,1.25rem)] [font-stretch:75%]">
          <Line>
            <Hole name="path" value="examples/restore-wallet.ts" />
          </Line>
          <Line className="pl-3">{'11  import { restoreWallet } from "../src/wallet";'}</Line>
          <Line>
            <Hole name="line" value="12" />
            <span>{`const seed = "${"abandon ".repeat(9)}`}</span>
          </Line>
          <Line className="flex-wrap max-sm:py-1 sm:pl-[26%]">
            <Hole name="kind" value="seed_phrase" />
            <Hole name="severity" value="critical" />
          </Line>
        </div>
        <div className="cover absolute inset-0 bg-sheet text-sheet-ink">
          <div className="tint absolute inset-0" />
        </div>
      </div>
      <figcaption className="mt-4 flex flex-wrap gap-x-10 gap-y-2 font-semibold">
        <span className="flex items-center gap-3">
          <span className="tint h-6 w-12 shrink-0" />
          Your code and your key stay on your machine
        </span>
        <span className="flex items-center gap-3">
          <span className="window h-6 w-12 shrink-0 rounded-md" />
          <span>
            The only four fields we receive<span className="sr-only">: path, line, kind and severity</span>, and only
            when you order a report
          </span>
        </span>
      </figcaption>
    </figure>
  );
}
