#!/usr/bin/env node
/**
 * Quillbench preflight.
 *
 * Enforces .cursor/rules/sarah-guardrails.mdc against the built dist/ tree
 * and the source files that produce it.
 *
 *   npm run build
 *   npm run test:preflight
 *
 * Does not call Stripe, does not deploy, and does not edit the site.
 * Exit 0 when every check passes, 1 when a violation is found, 2 when
 * this checker itself is broken.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(root, "dist");

const REQUIRED_ROUTES = [
  "/",
  "/pricing/",
  "/pricing/cover/",
  "/pricing/cover-check/",
  "/pricing/bundle/",
  "/tools/cover-brief/",
  "/tools/cover-file-check/",
  "/survey/",
  "/app",
  "/privacy/",
  "/terms/",
  "/faq/",
  "/support/",
  "/refund/",
  "/waitlist/",
  "/case-study/down-is-where-you-land/",
];

const REQUIRED_FUNCTIONS = [
  "create-checkout-session",
  "checkout-status",
  "cloud-save-library",
  "order-lookup",
];

const CHECKOUT_PAGES = [
  ["public/pricing/cover/index.html", "cover-design"],
  ["public/pricing/cover-check/index.html", "cover-check"],
  ["public/pricing/bundle/index.html", "studio-bundle"],
];

const SOCIAL_TAGS = [
  "og:title",
  "og:description",
  "og:image",
  "twitter:card",
  "twitter:title",
  "twitter:description",
  "twitter:image",
  "twitter:image:alt",
];

/** Public HTML / meta / alt copy. Mirrors the guardrail wording list. */
const FORBIDDEN_PHRASES = [
  { label: "made with AI", re: /made with ai/i },
  { label: "AI tools", re: /ai tools/i },
  { label: "artificial intelligence", re: /artificial intelligence/i },
  { label: "AI-generated", re: /ai-generated/i },
  { label: "v7g", re: /v7g/i },
  { label: "Bastrop", re: /bastrop/i },
  { label: "old pen name (Arteleus Solarian)", re: /arteleus(?:\s+solarian)?/i },
  { label: "veteran status", re: /\bveterans?\b/i },
];

const EM_DASH = /—|&mdash;|&#8212;|&#x2014;|\\u2014/i;

const PAYMENT_LINK = /^https:\/\/buy\.stripe\.com\/[A-Za-z0-9]+(?:\?[^"'<>\s]*)?$/;

const CHECK_ORDER = [
  "em-dash",
  "forbidden-copy",
  "route",
  "link",
  "social",
  "image",
  "stripe",
  "function",
];

const CHECK_TITLE = {
  "em-dash": "Em dashes in user-facing copy",
  "forbidden-copy": "Forbidden public wording",
  route: "Required routes",
  link: "Internal links",
  social: "Open Graph and Twitter cards",
  image: "Social preview images",
  stripe: "Stripe checkout wiring",
  function: "Netlify functions",
};

const findings = [];
const seen = new Set();

function add(check, file, line, message) {
  const key = `${check}|${file}|${line}|${message}`;
  if (seen.has(key)) return;
  seen.add(key);
  findings.push({ check, file, line: line || 0, message });
}

function rel(abs) {
  return path.relative(root, abs).split(path.sep).join("/");
}

function read(abs) {
  return fs.readFileSync(abs, "utf8");
}

function existsFile(abs) {
  try {
    return fs.statSync(abs).isFile();
  } catch {
    return false;
  }
}

function walk(absDir, accept, out = []) {
  if (!fs.existsSync(absDir)) return out;
  for (const ent of fs.readdirSync(absDir, { withFileTypes: true })) {
    if (ent.name === "node_modules" || ent.name === "dist" || ent.name.startsWith(".")) continue;
    const abs = path.join(absDir, ent.name);
    if (ent.isDirectory()) walk(abs, accept, out);
    else if (accept(ent.name, abs)) out.push(abs);
  }
  return out;
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === "\n") line++;
  return line;
}

function lineTextAt(text, line) {
  return (text.split("\n")[line - 1] ?? "").trim().replace(/\s+/g, " ");
}

function findLine(text, needle) {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) if (lines[i].includes(needle)) return i + 1;
  return 0;
}

function snippet(text, max = 160) {
  const s = text.replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

// --- user-facing copy ---
// TypeScript's scanner skips comments and does not treat regex literals as text.
// Em dashes count only in strings, template text, JSX text, and HTML outside
// script/style. That keeps code comments and character-class escapes out of the report.

function canStartRegex(prev) {
  // A slash after a value is division. Anywhere else the scanner should treat `/.../` as a regex
  // so a backtick inside a character class does not open a template.
  const valueEnd = new Set([
    ts.SyntaxKind.Identifier,
    ts.SyntaxKind.PrivateIdentifier,
    ts.SyntaxKind.NumericLiteral,
    ts.SyntaxKind.BigIntLiteral,
    ts.SyntaxKind.StringLiteral,
    ts.SyntaxKind.NoSubstitutionTemplateLiteral,
    ts.SyntaxKind.TemplateTail,
    ts.SyntaxKind.RegularExpressionLiteral,
    ts.SyntaxKind.CloseParenToken,
    ts.SyntaxKind.CloseBracketToken,
    ts.SyntaxKind.CloseBraceToken,
    ts.SyntaxKind.PlusPlusToken,
    ts.SyntaxKind.MinusMinusToken,
    ts.SyntaxKind.ThisKeyword,
    ts.SyntaxKind.SuperKeyword,
    ts.SyntaxKind.TrueKeyword,
    ts.SyntaxKind.FalseKeyword,
    ts.SyntaxKind.NullKeyword,
  ]);
  return !valueEnd.has(prev);
}

function forEachCodeToken(text, kind, variant, onToken) {
  const scanner = ts.createScanner(kind, true, variant, text);
  let prev = ts.SyntaxKind.Unknown;
  const pull = () => {
    let token = scanner.scan();
    if (token === ts.SyntaxKind.SlashToken && canStartRegex(prev)) {
      const rescanned = scanner.reScanSlashToken();
      if (rescanned !== ts.SyntaxKind.SlashToken) token = rescanned;
    }
    return token;
  };
  const visit = (token) => {
    if (token !== ts.SyntaxKind.RegularExpressionLiteral) onToken(scanner.getTokenPos(), scanner.getTextPos());
    prev = token;
  };
  let token = pull();
  while (token !== ts.SyntaxKind.EndOfFileToken) {
    visit(token);
    if (token === ts.SyntaxKind.TemplateHead || token === ts.SyntaxKind.TemplateMiddle) {
      token = scanTemplateSubstitution(scanner, pull, visit);
      continue;
    }
    token = pull();
  }
}

function scanTemplateSubstitution(scanner, pull, visit) {
  let depth = 0;
  let token = pull();
  while (token !== ts.SyntaxKind.EndOfFileToken) {
    if (token === ts.SyntaxKind.CloseBraceToken && depth === 0) {
      const tail = scanner.reScanTemplateToken(false);
      return tail;
    }
    visit(token);
    if (token === ts.SyntaxKind.TemplateHead || token === ts.SyntaxKind.TemplateMiddle) {
      token = scanTemplateSubstitution(scanner, pull, visit);
      continue;
    }
    if (token === ts.SyntaxKind.OpenBraceToken) depth++;
    else if (token === ts.SyntaxKind.CloseBraceToken) depth--;
    token = pull();
  }
  return token;
}

function codeEmDashLines(text, kind, variant) {
  const linesHit = new Set();
  forEachCodeToken(text, kind, variant, (start, end) => {
    const raw = text.slice(start, end);
    const at = raw.search(EM_DASH);
    if (at === -1) return;
    linesHit.add(lineNumberAt(text, start + at));
  });
  return linesHit;
}

function assertScanner() {
  const js = [
    'const a = "keep —"; // drop —',
    "/* block — */",
    "const r = /[\\u2014]/;",
    "const b = `t — ${1}`;",
    "/** jsdoc — */",
    'const c = `head ${"inner —"}`;',
    "const q = /[`\\u2014]/;",
    'const z = "after —";',
  ].join("\n");
  const lines = codeEmDashLines(js, ts.ScriptKind.JS, ts.LanguageVariant.Standard);
  if (!lines.has(1) || !lines.has(4) || !lines.has(6) || !lines.has(8)) {
    throw new Error(`missed a user-facing em dash: ${[...lines].join(",")}`);
  }
  if (lines.has(2) || lines.has(3) || lines.has(5) || lines.has(7)) {
    throw new Error(`flagged a comment or regex: ${[...lines].join(",")}`);
  }
  const jsx = "export function T(){ return <p>visible —</p>; }";
  if (codeEmDashLines(jsx, ts.ScriptKind.TSX, ts.LanguageVariant.JSX).size !== 1) {
    throw new Error("missed JSX text em dash");
  }
  const hidden = "export function T(){ return <p>{/* hidden — */}</p>; }";
  if (codeEmDashLines(hidden, ts.ScriptKind.TSX, ts.LanguageVariant.JSX).size !== 0) {
    throw new Error("flagged an em dash in a JSX comment");
  }
}

function scriptKindFor(fileRel) {
  if (/\.(tsx|jsx)$/.test(fileRel)) return { kind: ts.ScriptKind.TSX, variant: ts.LanguageVariant.JSX };
  if (/\.(ts|mts)$/.test(fileRel)) return { kind: ts.ScriptKind.TS, variant: ts.LanguageVariant.Standard };
  return { kind: ts.ScriptKind.JS, variant: ts.LanguageVariant.Standard };
}


// --- redirects and built files ---

function parseNetlifyToml(text) {
  const rules = [];
  const blocks = text.split(/\[\[redirects\]\]/).slice(1);
  for (const block of blocks) {
    const end = block.search(/\n\[\[|\n\[(?!\[)/);
    const body = end === -1 ? block : block.slice(0, end);
    const from = /(?:^|\n)\s*from\s*=\s*"([^"]*)"/.exec(body);
    const to = /(?:^|\n)\s*to\s*=\s*"([^"]*)"/.exec(body);
    if (!from || !to) continue;
    const status = /(?:^|\n)\s*status\s*=\s*(\d+)/.exec(body);
    rules.push({
      from: from[1],
      to: to[1],
      status: status ? Number(status[1]) : 301,
      force: /(?:^|\n)\s*force\s*=\s*true/.test(body),
      origin: "netlify.toml",
    });
  }
  return rules;
}

function parseRedirectsFile(text) {
  const rules = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 2) continue;
    const status = parts.length >= 3 && /^\d{3}$/.test(parts[2]) ? Number(parts[2]) : 301;
    rules.push({
      from: parts[0],
      to: parts[1],
      status,
      force: parts.includes("!"),
      origin: "public/_redirects",
    });
  }
  return rules;
}

function rulePath(from) {
  if (!from.includes("://")) return { host: null, path: from };
  const safe = from.replaceAll("*", "__SPLAT__");
  try {
    const url = new URL(safe);
    return { host: url.host, path: url.pathname.replaceAll("__SPLAT__", "*") };
  } catch {
    return { host: "*", path: from };
  }
}

function loadRedirects() {
  const rules = [];
  const tomlPath = path.join(root, "netlify.toml");
  const redirectsPath = path.join(root, "public/_redirects");
  if (existsFile(tomlPath)) rules.push(...parseNetlifyToml(read(tomlPath)));
  if (existsFile(redirectsPath)) rules.push(...parseRedirectsFile(read(redirectsPath)));
  return rules.map((rule) => ({ ...rule, ...rulePath(rule.from) }));
}

function findBuiltFile(urlPath) {
  let decoded = urlPath.split("?")[0].split("#")[0];
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    /* keep the raw path */
  }
  const normalized = path.posix.normalize(decoded.startsWith("/") ? decoded : `/${decoded}`);
  if (normalized.includes("..")) return null;
  const bare = normalized.replace(/^\/+/, "");
  const candidates = [];
  if (!bare) candidates.push("index.html");
  else {
    candidates.push(bare);
    if (!path.posix.extname(bare)) {
      const trimmed = bare.replace(/\/$/, "");
      candidates.push(`${trimmed}.html`);
      candidates.push(`${trimmed}/index.html`);
    }
  }
  for (const candidate of candidates) {
    const abs = path.resolve(distDir, ...candidate.split("/"));
    if (abs !== distDir && !abs.startsWith(distDir + path.sep)) continue;
    if (existsFile(abs)) return candidate.split(path.sep).join("/");
  }
  return null;
}

const FUNCTION_EXTS = [".mjs", ".js", ".mts", ".ts", ".cjs"];

function findFunctionFile(name) {
  if (!/^[a-z0-9-]+$/i.test(name)) return null;
  const dir = path.join(root, "netlify/functions");
  for (const ext of FUNCTION_EXTS) {
    const abs = path.join(dir, name + ext);
    if (existsFile(abs)) return abs;
  }
  return null;
}

function functionExportsHandler(source) {
  return (
    /export\s+(async\s+)?function\s+handler\b/.test(source) ||
    /export\s*\{[^}]*\bhandler\b/.test(source) ||
    /exports\.handler\s*=/.test(source) ||
    /export\s+default\s+(async\s+)?(function|\()/.test(source) ||
    /export\s+default\s+async\b/.test(source)
  );
}

function redirectTarget(rule, pathname) {
  let dest = rule.to;
  if (rule.path.endsWith("*")) {
    const prefix = rule.path.slice(0, -1);
    dest = dest.replaceAll(":splat", pathname.slice(prefix.length));
  }
  if (/^https?:\/\//i.test(dest)) {
    try {
      const url = new URL(dest);
      const host = url.hostname.replace(/^www\./, "");
      if (host === "quillbench.app") return { external: false, path: url.pathname || "/" };
      return { external: true, url: dest };
    } catch {
      return { external: true, url: dest };
    }
  }
  const pathOnly = dest.split("?")[0].split("#")[0] || "/";
  return { external: false, path: pathOnly.startsWith("/") ? pathOnly : `/${pathOnly}` };
}

function matchingRules(rules, pathname) {
  const local = rules.filter((rule) => !rule.host);
  const exact = local.filter((rule) => rule.path === pathname);
  if (exact.length) return exact;
  const other = pathname.endsWith("/") ? pathname.slice(0, -1) : `${pathname}/`;
  const slash = other && local.filter((rule) => rule.path === other);
  if (slash && slash.length) return slash;
  return local.filter((rule) => rule.path.endsWith("*") && pathname.startsWith(rule.path.slice(0, -1)));
}

function resolvePath(rules, pathname, depth = 0, seen = new Set()) {
  const fn = pathname.match(/^\/\.netlify\/functions\/([^/]+)\/?$/);
  if (fn) {
    return findFunctionFile(fn[1])
      ? { ok: true, kind: "function", name: fn[1] }
      : { ok: false, reason: `Netlify function ${fn[1]} is not in netlify/functions` };
  }
  if (depth > 8 || seen.has(pathname)) return { ok: false, reason: `redirect loop at ${pathname}` };
  seen.add(pathname);
  const file = findBuiltFile(pathname);
  const rule = matchingRules(rules, pathname)[0];
  if (file && !(rule && rule.force)) return { ok: true, kind: "file", file };
  if (rule) {
    const target = redirectTarget(rule, pathname);
    if (target.external) return { ok: true, kind: "external", url: target.url };
    return resolvePath(rules, target.path, depth + 1, seen);
  }
  if (file) return { ok: true, kind: "file", file };
  return { ok: false, reason: "no built file or redirect" };
}

function htmlProblems(text) {
  const problems = [];
  const lower = text.toLowerCase();
  if (!lower.includes("<html")) problems.push("missing <html>");
  if (!lower.includes("</html>")) problems.push("missing </html>");
  if (!lower.includes("<head")) problems.push("missing <head>");
  if (!lower.includes("<body")) problems.push("missing <body>");
  if (!/<title\b[^>]*>[^<]+<\/title>/i.test(text)) problems.push("missing non-empty <title>");
  return problems;
}

// --- copy ---

function copySourceFiles() {
  const files = [];
  const index = path.join(root, "index.html");
  if (existsFile(index)) files.push(index);
  const htmlAndJs = (name) => name.endsWith(".html") || name.endsWith(".js");
  files.push(...walk(path.join(root, "public"), htmlAndJs));
  const code = (name) => /\.(tsx|ts|jsx|js|mjs)$/.test(name);
  files.push(...walk(path.join(root, "src"), code));
  files.push(...walk(path.join(root, "netlify/functions"), code));
  return files;
}

function recordEmDash(fileRel, fullText, line, distRel) {
  const body = fullText.split("\n")[line - 1] ?? "";
  if (distRel && sourceTwinHasLine(distRel, body)) return;
  add("em-dash", fileRel, line, snippet(body));
}

function recordCodeEmDashes(fileRel, fullText, sliceText, sliceStart, kind, variant, distRel) {
  const seen = new Set();
  const base = lineNumberAt(fullText, sliceStart) - 1;
  forEachCodeToken(sliceText, kind, variant, (start, end) => {
    const raw = sliceText.slice(start, end);
    const at = raw.search(EM_DASH);
    if (at === -1) return;
    const line = base + lineNumberAt(sliceText, start + at);
    if (seen.has(line)) return;
    seen.add(line);
    recordEmDash(fileRel, fullText, line, distRel);
  });
}

function embeddedRanges(html, tag) {
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "gi");
  const ranges = [];
  for (const match of html.matchAll(re)) {
    const openEnd = html.indexOf(">", match.index) + 1;
    ranges.push([openEnd, openEnd + match[1].length]);
  }
  return ranges;
}

function publicHtmlText(html) {
  const chars = html.split("");
  const blank = (from, to) => {
    for (let i = from; i < to && i < chars.length; i++) if (chars[i] !== "\n") chars[i] = " ";
  };
  for (const tag of ["script", "style"]) {
    for (const [from, to] of embeddedRanges(html, tag)) blank(from, to);
  }
  let i = 0;
  while (i < chars.length) {
    if (chars[i] === "<" && chars[i + 1] === "!" && chars[i + 2] === "-" && chars[i + 3] === "-") {
      const start = i;
      i += 4;
      while (i < chars.length && !(chars[i] === "-" && chars[i + 1] === "-" && chars[i + 2] === ">")) i++;
      i = Math.min(chars.length, i + 3);
      blank(start, i);
      continue;
    }
    i++;
  }
  return chars.join("");
}

function sourceTwinHasLine(distRel, line) {
  const trimmed = line.trim();
  if (!trimmed) return false;
  const twins = distRel === "index.html" ? ["index.html"] : [`public/${distRel}`];
  for (const twin of twins) {
    const abs = path.join(root, twin);
    if (existsFile(abs) && read(abs).includes(trimmed)) return true;
  }
  return false;
}

function scanHtmlCopy(fileRel, html, distRel) {
  for (const [from, to] of embeddedRanges(html, "script")) {
    recordCodeEmDashes(
      fileRel,
      html,
      html.slice(from, to),
      from,
      ts.ScriptKind.JS,
      ts.LanguageVariant.Standard,
      distRel,
    );
  }
  const masked = publicHtmlText(html);
  const seen = new Set();
  const re = new RegExp(EM_DASH.source, "gi");
  for (const match of masked.matchAll(re)) {
    const line = lineNumberAt(html, match.index ?? 0);
    if (seen.has(line)) continue;
    seen.add(line);
    recordEmDash(fileRel, html, line, distRel);
  }
  const maskedLines = masked.split("\n");
  const originalLines = html.split("\n");
  for (let i = 0; i < maskedLines.length; i++) {
    const labels = FORBIDDEN_PHRASES.filter((phrase) => phrase.re.test(maskedLines[i])).map((phrase) => phrase.label);
    if (!labels.length) continue;
    if (distRel && sourceTwinHasLine(distRel, originalLines[i] ?? "")) continue;
    add("forbidden-copy", fileRel, i + 1, `${labels.join(", ")}: ${snippet(originalLines[i] ?? "")}`);
  }
}

function scanCopy() {
  for (const abs of copySourceFiles()) {
    const text = read(abs);
    const fileRel = rel(abs);
    if (fileRel.endsWith(".html")) {
      scanHtmlCopy(fileRel, text, null);
      continue;
    }
    const { kind, variant } = scriptKindFor(fileRel);
    recordCodeEmDashes(fileRel, text, text, 0, kind, variant, null);
  }

  if (!fs.existsSync(distDir)) return;
  for (const abs of walk(distDir, (name) => name.endsWith(".html"))) {
    const distRel = path.relative(distDir, abs).split(path.sep).join("/");
    scanHtmlCopy(`dist/${distRel}`, read(abs), distRel);
  }
}

// --- routes, links, social, images ---

function citeHtml(distRel, needle) {
  const sourceRel = distRel === "index.html" ? "index.html" : `public/${distRel}`;
  const sourceAbs = path.join(root, sourceRel);
  if (existsFile(sourceAbs)) {
    const line = needle ? findLine(read(sourceAbs), needle) : 0;
    if (!needle || line) return { file: sourceRel, line };
  }
  const built = read(path.join(distDir, ...distRel.split("/")));
  return { file: `dist/${distRel}`, line: needle ? findLine(built, needle) : 1 };
}

function listDistHtml() {
  return walk(distDir, (name) => name.endsWith(".html")).sort();
}

function checkRoutes(rules) {
  for (const route of REQUIRED_ROUTES) {
    const resolved = resolvePath(rules, route);
    if (!resolved.ok) {
      add(
        "route",
        "netlify.toml",
        0,
        `${route} is not in dist/ and has no redirect in netlify.toml or public/_redirects (${resolved.reason}).`,
      );
      continue;
    }
    if (resolved.kind === "external") {
      add("route", "netlify.toml", 0, `${route} redirects off-site to ${resolved.url}.`);
      continue;
    }
    if (resolved.kind === "function") {
      add("route", "netlify.toml", 0, `${route} resolves to a function, not an HTML page.`);
      continue;
    }
    const abs = path.join(distDir, ...resolved.file.split("/"));
    const problems = htmlProblems(read(abs));
    if (problems.length) {
      add("route", `dist/${resolved.file}`, 0, `${route} resolves to dist/${resolved.file}, but that HTML is invalid (${problems.join("; ")}).`);
    }
  }
}

function attributeValues(html, name) {
  const values = [];
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "gi");
  for (const match of html.matchAll(re)) {
    values.push({ value: match[1] ?? match[2] ?? "", index: match.index ?? 0 });
  }
  return values;
}

function checkLinks(rules) {
  for (const abs of listDistHtml()) {
    const html = read(abs);
    const distRel = path.relative(distDir, abs).split(path.sep).join("/");
    for (const name of ["href", "src"]) {
      for (const attr of attributeValues(html, name)) {
        const value = attr.value.trim();
        if (!value.startsWith("/") || value.startsWith("//")) continue;
        const pathname = value.split("?")[0].split("#")[0] || "/";
        const resolved = resolvePath(rules, pathname);
        if (resolved.ok) continue;
        const cite = citeHtml(distRel, value);
        add("link", cite.file, cite.line || lineNumberAt(html, attr.index), `${name}="${value}" does not resolve (${resolved.reason}).`);
      }
    }
  }
}

function metaMap(html) {
  const map = new Map();
  const re = /<meta\b[^>]*>/gi;
  for (const match of html.matchAll(re)) {
    const tag = match[0];
    const key = (attrOf(tag, "property") || attrOf(tag, "name") || "").trim().toLowerCase();
    if (!key) continue;
    const content = (attrOf(tag, "content") || "").trim();
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(content);
  }
  return map;
}

function attrOf(tag, name) {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag);
  return match ? (match[1] ?? match[2] ?? "") : "";
}

function presentMeta(map, key) {
  return (map.get(key) || []).some((value) => value.trim().length > 0);
}

function checkSocial() {
  for (const abs of listDistHtml()) {
    const html = read(abs);
    const distRel = path.relative(distDir, abs).split(path.sep).join("/");
    const map = metaMap(html);
    const missing = SOCIAL_TAGS.filter((tag) => !presentMeta(map, tag));
    if (!missing.length) continue;
    const cite = citeHtml(distRel, "");
    add("social", cite.file, 0, `missing ${missing.join(", ")}.`);
  }
}

function socialImageRefs() {
  const uses = new Map();
  for (const abs of listDistHtml()) {
    const html = read(abs);
    const distRel = path.relative(distDir, abs).split(path.sep).join("/");
    const map = metaMap(html);
    for (const tag of ["og:image", "twitter:image"]) {
      for (const content of map.get(tag) || []) {
        if (!content.trim()) continue;
        const resolved = resolveImageRef(distRel, content.trim());
        const key = resolved.pathname || resolved.error || content.trim();
        if (!uses.has(key)) uses.set(key, { resolved, pages: [] });
        const bucket = uses.get(key);
        if (!bucket.pages.some((page) => page.file === distRel && page.tag === tag)) {
          bucket.pages.push({ file: distRel, tag });
        }
      }
    }
  }
  return uses;
}

function resolveImageRef(distRel, content) {
  if (content.startsWith("data:")) return { error: "data URI" };
  if (content.startsWith("/")) {
    return { pathname: content.split("?")[0].split("#")[0] };
  }
  if (/^https?:\/\//i.test(content)) {
    try {
      const url = new URL(content);
      const host = url.hostname.replace(/^www\./, "");
      if (host !== "quillbench.app") return { error: `external URL ${content}` };
      return { pathname: url.pathname };
    } catch {
      return { error: `unparseable URL ${content}` };
    }
  }
  const dir = path.posix.dirname(`/${distRel}`);
  return { pathname: path.posix.normalize(path.posix.join(dir, content.split("?")[0].split("#")[0])) };
}

function pageList(pages) {
  const cited = [...new Set(pages.map((page) => citeHtml(page.file, "").file))];
  return cited.join(", ");
}

function classifyJpeg(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return { kind: "not-jpeg" };
  let i = 2;
  while (i < buf.length - 1) {
    if (buf[i] !== 0xff) return { kind: "malformed" };
    while (i < buf.length && buf[i] === 0xff) i++;
    if (i >= buf.length) break;
    const marker = buf[i++];
    if (marker === 0xd9 || marker === 0xda) return { kind: "no-sof" };
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (i + 1 >= buf.length) return { kind: "truncated" };
    const length = (buf[i] << 8) | buf[i + 1];
    if (length < 2 || i + length > buf.length) return { kind: "truncated" };
    if (marker === 0xc0) return { kind: "baseline" };
    if (marker === 0xc2) return { kind: "progressive" };
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { kind: "other", marker };
    }
    i += length;
  }
  return { kind: "no-sof" };
}

function checkImages() {
  for (const [key, bucket] of socialImageRefs()) {
    const where = pageList(bucket.pages);
    if (!bucket.resolved.pathname) {
      add("image", where.split(", ")[0] || "dist", 0, `social image ${key} is not a file in this build (used by ${where}).`);
      continue;
    }
    const pathname = bucket.resolved.pathname;
    const built = findBuiltFile(pathname);
    if (!built) {
      add("image", where.split(", ")[0] || "dist", 0, `${pathname} is referenced by ${where} and is not in dist/.`);
      continue;
    }
    const ext = path.posix.extname(built).toLowerCase();
    const buf = fs.readFileSync(path.join(distDir, ...built.split("/")));
    if (ext === ".png") {
      const png = buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
      if (!png) add("image", `dist/${built}`, 0, `${pathname} is named like a PNG but is not a PNG (used by ${where}).`);
      continue;
    }
    if (ext !== ".jpg" && ext !== ".jpeg") {
      add("image", `dist/${built}`, 0, `${pathname} must be a baseline JPEG or a PNG (used by ${where}).`);
      continue;
    }
    const frame = classifyJpeg(buf);
    if (frame.kind === "baseline") continue;
    if (frame.kind === "progressive") {
      add(
        "image",
        `dist/${built}`,
        0,
        `${pathname} is a progressive JPEG (SOF2 0xFFC2). Social images must be baseline JPEG (SOF0 0xFFC0) or PNG. Used by ${where}.`,
      );
      continue;
    }
    add("image", `dist/${built}`, 0, `${pathname} is not a baseline JPEG (${frame.kind}). Used by ${where}.`);
  }
}

// --- Stripe and functions ---

function allowedPackages(source) {
  const match = /ALLOWED_PACKAGES\s*=\s*new Set\(\s*\[([\s\S]*?)\]\s*\)/.exec(source);
  if (!match) return new Set();
  return new Set([...match[1].matchAll(/["']([a-z0-9-]+)["']/gi)].map((item) => item[1]));
}

function checkStripe() {
  const fnAbs = path.join(root, "netlify/functions/create-checkout-session.mjs");
  if (!existsFile(fnAbs)) {
    add("stripe", "netlify/functions/create-checkout-session.mjs", 0, "create-checkout-session function file is missing.");
    return;
  }
  const source = read(fnAbs);
  const file = "netlify/functions/create-checkout-session.mjs";
  if (!functionExportsHandler(source)) add("stripe", file, 0, "does not export a handler.");
  if (!/checkout\.sessions\.create\s*\(/.test(source)) add("stripe", file, 0, "does not create a Stripe Checkout Session.");
  if (!/process\.env\.STRIPE_SECRET_KEY/.test(source)) add("stripe", file, 0, "does not read STRIPE_SECRET_KEY from the environment.");
  if (/sk_(live|test)_[A-Za-z0-9]/.test(source)) add("stripe", file, 0, "contains a hardcoded Stripe secret key.");
  const allowed = allowedPackages(source);
  if (!allowed.size) add("stripe", file, 0, "ALLOWED_PACKAGES could not be read.");

  const billingAbs = path.join(root, "src/lib/billing.ts");
  if (!existsFile(billingAbs)) {
    add("stripe", "src/lib/billing.ts", 0, "billing module is missing.");
  } else {
    const billing = read(billingAbs);
    if (!billing.includes("/.netlify/functions/create-checkout-session")) {
      add("stripe", "src/lib/billing.ts", findLine(billing, "STRIPE_CHECKOUT_SESSION_URL"), "Checkout Session URL is not /.netlify/functions/create-checkout-session.");
    }
  }

  for (const [page, packageId] of CHECKOUT_PAGES) {
    const abs = path.join(root, page);
    if (!existsFile(abs)) {
      add("stripe", page, 0, `checkout page is missing, so ${packageId} has no button.`);
      continue;
    }
    const html = read(abs);
    const fetchWired =
      html.includes("/.netlify/functions/create-checkout-session") &&
      (html.includes(`"packageId": "${packageId}"`) ||
        html.includes(`'packageId': '${packageId}'`) ||
        html.includes(`packageId: "${packageId}"`) ||
        html.includes(`packageId: '${packageId}'`));
    const links = [...html.matchAll(/https:\/\/buy\.stripe\.com\/[^\s"'<>]*/g)].map((item) => item[0]);
    const validLink = links.some((link) => PAYMENT_LINK.test(link));
    if (!fetchWired && !validLink) {
      add("stripe", page, 0, `no create-checkout-session call for ${packageId} and no valid buy.stripe.com Payment Link.`);
    }
    if (html.includes("create-checkout-session")) {
      for (const id of html.matchAll(/packageId\s*:\s*["']([^"']+)["']/g)) {
        if (allowed.size && !allowed.has(id[1])) {
          add("stripe", page, findLine(html, id[0]), `packageId "${id[1]}" is not in create-checkout-session ALLOWED_PACKAGES.`);
        }
      }
    }
  }

  const surfaces = [
    ...walk(path.join(root, "public"), (name) => name.endsWith(".html") || name.endsWith(".js")),
    ...walk(path.join(root, "src"), (name) => /\.(tsx|ts|jsx|js)$/.test(name)),
  ];
  const index = path.join(root, "index.html");
  if (existsFile(index)) surfaces.push(index);
  for (const abs of surfaces) {
    const text = read(abs);
    // A bare https://buy.stripe.com/ prefix is how click tracking finds Payment Links.
    // It is not a checkout URL. Only a link with an id is checked.
    for (const match of text.matchAll(/https:\/\/buy\.stripe\.com\/[A-Za-z0-9][^\s"'<>]*/g)) {
      const url = match[0].replace(/[),;]+$/, "");
      if (PAYMENT_LINK.test(url)) continue;
      add("stripe", rel(abs), lineNumberAt(text, match.index ?? 0), `invalid Stripe Payment Link ${url}.`);
    }
  }
}

function checkFunctions() {
  for (const name of REQUIRED_FUNCTIONS) {
    const abs = findFunctionFile(name);
    if (!abs) {
      add("function", "netlify/functions", 0, `${name} is missing (expected netlify/functions/${name}.mjs, .js, or .ts exporting a handler).`);
      continue;
    }
    const source = read(abs);
    if (!functionExportsHandler(source)) add("function", rel(abs), 0, `${name} does not export a handler.`);
  }
}

function printReport(stats) {
  const grouped = new Map(CHECK_ORDER.map((check) => [check, []]));
  for (const finding of findings) grouped.get(finding.check).push(finding);
  for (const list of grouped.values()) {
    list.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.message.localeCompare(b.message));
  }

  const failed = findings.length > 0;
  console.log(failed ? `Preflight FAILED: ${findings.length} violation${findings.length === 1 ? "" : "s"}.` : "Preflight passed.");
  console.log("");
  console.log("Summary");
  for (const check of CHECK_ORDER) {
    const count = grouped.get(check).length;
    console.log(`- ${count ? "FAIL" : "PASS"} ${CHECK_TITLE[check]}${count ? `: ${count}` : ""}`);
  }
  console.log("");
  console.log(
    `Scanned ${stats.pages} built HTML page${stats.pages === 1 ? "" : "s"}, ${stats.copyFiles} source files, ${stats.redirects} redirect rules, ${stats.images} social image${stats.images === 1 ? "" : "s"}.`,
  );

  if (!failed) return;
  console.log("");
  for (const check of CHECK_ORDER) {
    const list = grouped.get(check);
    if (!list.length) continue;
    console.log(`## ${CHECK_TITLE[check]} (${list.length})`);
    for (const finding of list) {
      const at = finding.line ? `${finding.file}:${finding.line}` : finding.file;
      console.log(`- ${at}: ${finding.message}`);
    }
    console.log("");
  }
}

function main() {
    try {
    assertScanner();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(2);
  }

  if (!fs.existsSync(distDir)) {
    console.error("dist/ is missing. Run npm run build, then npm run test:preflight.");
    process.exit(1);
  }

  const rules = loadRedirects();
  scanCopy();
  checkRoutes(rules);
  checkLinks(rules);
  checkSocial();
  checkImages();
  checkStripe();
  checkFunctions();

  printReport({
    pages: listDistHtml().length,
    copyFiles: copySourceFiles().length,
    redirects: rules.length,
    images: socialImageRefs().size,
  });
  process.exit(findings.length ? 1 : 0);
}

main();
