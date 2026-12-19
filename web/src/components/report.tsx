import { parseInline, parseReport, type ReportBlock } from "@/lib/findings-report";

function Inline({ text }: { text: string }) {
  return parseInline(text).map((part, index) => {
    if (part.type === "code") {
      return (
        <code key={index} className="rounded bg-bg px-1 py-0.5 font-mono wrap-anywhere">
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
        <h3 className={`mt-10 font-bold first:mt-0 ${block.level === 1 ? "text-3xl" : "text-2xl"}`}>
          <Inline text={block.text} />
        </h3>
      ) : (
        <h4 className="mt-8 text-lg font-bold first:mt-0">
          <Inline text={block.text} />
        </h4>
      );
    case "code":
      return (
        <pre tabIndex={0} className="mt-4 overflow-x-auto rounded-md bg-bg p-4 font-mono">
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
    <div className="max-w-[70ch] leading-relaxed">
      {parseReport(markdown).map((block, index) => (
        <Block key={index} block={block} />
      ))}
    </div>
  );
}
