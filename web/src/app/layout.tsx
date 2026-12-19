import type { Metadata } from "next";
import { Atkinson_Hyperlegible_Mono, Atkinson_Hyperlegible_Next } from "next/font/google";
import Link from "next/link";
import "./globals.css";

// Drawn to keep 0/O and 1/l/I apart, which matters for paths and addresses.
const sans = Atkinson_Hyperlegible_Next({
  variable: "--font-atkinson",
  subsets: ["latin"],
  fallback: ["system-ui", "sans-serif"],
});

const mono = Atkinson_Hyperlegible_Mono({
  variable: "--font-atkinson-mono",
  subsets: ["latin"],
  fallback: ["ui-monospace", "monospace"],
});

export const metadata: Metadata = {
  title: { default: "zec-keyguard: find leaked Zcash keys in your code", template: "%s | zec-keyguard" },
  description:
    "A free scanner that finds Zcash seed phrases, spending keys and viewing keys in code, and an AI report you can buy with ZEC.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col font-sans">
        <header className="on-band bg-band text-band-ink">
          <div className="mx-auto flex w-full max-w-6xl items-baseline justify-between gap-4 px-5 py-4 sm:px-8">
            <Link href="/" className="text-lg font-bold tracking-tight">
              zec-keyguard
            </Link>
            <a
              href="https://github.com/Nurswizz/zec-keyguard"
              className="text-band-muted underline hover:text-band-ink"
            >
              Source on GitHub
            </a>
          </div>
        </header>
        <main className="flex-1">{children}</main>
        <footer className="border-t border-line">
          <p className="mx-auto w-full max-w-6xl px-5 py-6 text-muted sm:px-8">
            The scanner works offline. This site only receives a report request: the path, line, kind and severity of
            each finding.
          </p>
        </footer>
      </body>
    </html>
  );
}
