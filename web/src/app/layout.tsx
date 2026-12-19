import type { Metadata } from "next";
import { Martian_Mono, Special_Gothic, Special_Gothic_Expanded_One } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const sans = Special_Gothic({
  variable: "--font-gothic",
  subsets: ["latin"],
  fallback: ["system-ui", "sans-serif"],
});

const display = Special_Gothic_Expanded_One({
  variable: "--font-gothic-expanded",
  weight: "400",
  subsets: ["latin"],
  fallback: ["system-ui", "sans-serif"],
});

// Keeps 0/O and 1/l/I apart, which matters for paths and addresses.
const mono = Martian_Mono({
  variable: "--font-martian",
  axes: ["wdth"],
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
    <html lang="en" className={`${sans.variable} ${display.variable} ${mono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col font-sans text-lg">
        <header className="container-page flex items-center justify-between gap-4 py-3">
          <Link href="/" className="inline-flex min-h-11 items-center font-display text-xl">
            zec-keyguard
          </Link>
          <a
            href="https://github.com/Nurswizz/zec-keyguard"
            className="inline-flex min-h-11 items-center font-semibold underline hover:decoration-2"
          >
            <span className="max-sm:sr-only">Source on&nbsp;</span>GitHub
          </a>
        </header>
        <main className="flex-1">{children}</main>
        <footer className="relative mt-16 py-10">
          <div aria-hidden className="tint absolute inset-0" />
          <div className="container-page relative">
            <p className="window max-w-[62ch] px-6 py-5">
              The scanner works offline. This site only receives a report request: the path, line, kind and severity of
              each finding.
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
