import { parseInline, parseReport, type ReportBlock } from "@/lib/findings-report";

function Inline({ text }: { text: string }) {
  return parseInline(text).map((part, index) => {
    if (part.type === "code") {
      return (
        <code key={index} className="rounded bg-well px-1.5 py-0.5 font-mono text-[0.875em] wrap-anywhere">
          {part.text}
        </code>
      );
    }
    if (part.type === "strong") return <strong key={index}>{part.text}</strong>;
    if (part.type === "em") return <em key={index}>{part.text}</em>;
    return part.text;
  });
}

function Block({ block }: { block: ReportBlock }) {
  switch (block.type) {
    case "heading":
      return block.level <= 2 ? (
        <h2
          className={`mt-12 font-display first:mt-0 ${block.level === 1 ? "text-3xl sm:text-4xl" : "text-2xl"}`}
        >
          <Inline text={block.text} />
        </h2>
      ) : (
        <h3 className="mt-8 text-xl font-bold first:mt-0">
          <Inline text={block.text} />
        </h3>
      );
    case "code":
      return (
        <pre tabIndex={0} className="mt-4 overflow-x-auto rounded-lg bg-well p-4 font-mono text-base">
          <code>{block.text}</code>
        </pre>
      );
    case "list": {
      const items = block.items.map((item, index) => (
        <li key={index}>
          <Inline text={item} />
        </li>
      ));
      return block.start === null ? (
        <ul className="mt-3 list-disc space-y-2 pl-6">{items}</ul>
      ) : (
        <ol start={block.start} className="mt-3 list-decimal space-y-2 pl-6">
          {items}
        </ol>
      );
    }
    case "paragraph":
      return (
        <p className="mt-3">
          <Inline text={block.text} />
        </p>
      );
  }
}

export function Report({ markdown }: { markdown: string }) {
  return (
    <div className="max-w-[70ch] min-w-0 leading-relaxed">
      {parseReport(markdown).map((block, index) => (
        <Block key={index} block={block} />
      ))}
    </div>
  );
}
