import { CopyButton } from "@/components/copy-button";
import { RedactionFigure } from "@/components/redaction-figure";
import { ScanWorkspace } from "@/components/scan-workspace";

const COMMAND = "cargo run --manifest-path cli/Cargo.toml -- . --json";

export default function Home() {
  return (
    <>
      <section className="on-band bg-band text-band-ink">
        <div className="mx-auto grid w-full max-w-6xl items-center gap-x-12 gap-y-10 px-5 pt-8 pb-14 sm:px-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:pt-12 lg:pb-16">
          <div>
            <h1 className="text-4xl leading-[1.08] font-bold tracking-tight sm:text-5xl lg:text-6xl">
              Find leaked Zcash keys in your code
            </h1>
            <p className="mt-5 max-w-[52ch] text-lg text-band-muted">
              A free scanner that lists the seed phrases, spending keys and viewing keys left in your files. Keys never
              leave your machine.
            </p>
            <div className="mt-8 flex flex-col gap-3 rounded-lg bg-black/25 p-3 pl-4 sm:flex-row sm:items-center">
              <code className="flex min-w-0 flex-1 flex-wrap gap-x-[1ch] font-mono lg:text-sm xl:text-[0.9rem]">
                {COMMAND.split(" ").map((word, index) => (
                  <span key={index} className="whitespace-nowrap">
                    {word}{" "}
                  </span>
                ))}
              </code>
              <CopyButton text={COMMAND} label="Copy" className="hover:bg-white/10" />
            </div>
            <p className="mt-3 text-band-muted">
              Run it from a clone of the repository. Replace the dot with the path to your project.
            </p>
          </div>
          <RedactionFigure />
        </div>
      </section>
      <div className="mx-auto w-full max-w-6xl px-5 py-12 sm:px-8 lg:py-16">
        <ScanWorkspace />
      </div>
    </>
  );
}
