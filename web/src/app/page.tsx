import { CopyButton } from "@/components/copy-button";
import { Economics } from "@/components/economics";
import { MaskFigure } from "@/components/mask-figure";
import { ScanWorkspace } from "@/components/scan-workspace";

const COMMAND = "cargo run --manifest-path cli/Cargo.toml -- . --json";

export default function Home() {
  return (
    <>
      <section className="container-page pt-4 lg:pt-6">
        <h1 className="font-display text-[clamp(2.125rem,6.5vw,5.5rem)] leading-[1.02] tracking-[-0.02em]">
          Find leaked Zcash keys in your code
        </h1>
        <div className="mt-6 grid gap-x-12 gap-y-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <p className="max-w-[46ch] text-xl leading-snug text-pretty">
            A free scanner that lists the seed phrases, spending keys and viewing keys left in your files. Keys never
            leave your machine.
          </p>
          <div>
            <div className="window flex flex-col gap-3 p-3 pl-5 sm:flex-row sm:items-center">
              <code className="flex min-w-0 flex-1 flex-wrap gap-x-[1ch] font-mono text-base">
                {COMMAND.split(" ").map((word, index) => (
                  <span key={index} className="whitespace-nowrap">
                    {word}{" "}
                  </span>
                ))}
              </code>
              <CopyButton text={COMMAND} label="Copy" />
            </div>
            <p className="mt-3">
              Run it from a clone of the repository, with the path to your project in place of the dot. Then{" "}
              <a href="#scan-output" className="font-semibold underline hover:decoration-2">
                paste the result
              </a>
              .
            </p>
          </div>
        </div>
        <MaskFigure />
      </section>
      <section className="container-page mt-12 lg:mt-16">
        <ScanWorkspace />
      </section>
      <Economics />
    </>
  );
}
