import { FINDING_KINDS, type Finding, type FindingKind, type Severity } from "#lib/contract";
import { HttpError } from "#lib/server/http";

const MAX_BODY_BYTES = 128 * 1024;
const MAX_FINDINGS = 200;
const MAX_PATH_LENGTH = 512;
const SEVERITIES: Severity[] = ["critical", "high"];
// Control, invisible and bidirectional characters, line separators, broken surrogates.
const UNSAFE_CHARACTERS = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

export async function readFindings(request: Request): Promise<Finding[]> {
  const text = await readBody(request);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new HttpError(400, "The request body is not valid JSON.");
  }
  const findings = isRecord(body) ? body.findings : undefined;
  if (!Array.isArray(findings) || findings.length < 1 || findings.length > MAX_FINDINGS) {
    throw new HttpError(400, `"findings" must be a list of 1 to ${MAX_FINDINGS} items.`);
  }
  return findings.map(parseFinding);
}

async function readBody(request: Request): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  for (let next = await reader?.read(); next?.value; next = await reader?.read()) {
    size += next.value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader?.cancel();
      throw new HttpError(413, "The request body is too large.");
    }
    chunks.push(next.value);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    throw new HttpError(400, "The request body is not valid UTF-8.");
  }
}

function parseFinding(value: unknown, index: number): Finding {
  const fail = (reason: string) => new HttpError(400, `Finding ${index + 1}: ${reason}`);
  if (!isRecord(value)) throw fail("must be an object.");
  const { path, line, kind, severity, ...unknown } = value;
  if (Object.keys(unknown).length > 0) throw fail("only path, line, kind and severity are allowed.");
  if (typeof path !== "string" || path.length < 1 || path.length > MAX_PATH_LENGTH) {
    throw fail(`path must be 1 to ${MAX_PATH_LENGTH} characters.`);
  }
  if (UNSAFE_CHARACTERS.test(path)) throw fail("path contains control or invisible characters.");
  if (!Number.isSafeInteger(line) || (line as number) < 1) throw fail("line must be a positive whole number.");
  if (!FINDING_KINDS.includes(kind as FindingKind)) throw fail("unknown kind.");
  if (!SEVERITIES.includes(severity as Severity)) throw fail("unknown severity.");
  return { path, line: line as number, kind: kind as FindingKind, severity: severity as Severity };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
