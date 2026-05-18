#!/usr/bin/env node
/**
 * @file scripts/audit-documentation.mjs
 * @purpose Audit Zero-Assumption Documentation coverage across TS, Python, SQL, and config files
 * @connections Reads .cursorrules, docs/patterns/zero-assumption-documentation.md; writes memory-bank/documentation-audit-*.md
 * @owner Documentation Standards
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const MEMORY_BANK = path.join(ROOT, "memory-bank");
const TODAY = new Date().toISOString().split("T")[0];

// ANSI helpers
const R = "\x1b[31m";
const G = "\x1b[32m";
const Y = "\x1b[33m";
const C = "\x1b[36m";
const RST = "\x1b[0m";

function log(msg) {
  console.log(msg);
}
function ok(msg) {
  console.log(G + msg + RST);
}
function warn(msg) {
  console.log(Y + msg + RST);
}
function err(msg) {
  console.log(R + msg + RST);
}
function info(msg) {
  console.log(C + msg + RST);
}

// Tier classification
function classifyTier(relPath) {
  const rp = relPath.replace(/\\/g, "/");
  const low = rp.toLowerCase();

  if (rp.startsWith("packages/shared/") && rp.endsWith(".ts")) return 1;
  if (rp.startsWith("apps/api/src/routes/") && /\.(ts|tsx)$/.test(rp)) return 1;
  if (rp.startsWith("apps/api/migrations/") && rp.endsWith(".sql")) return 1;
  if (rp.startsWith("follow_up_boss/") && rp.endsWith(".py")) return 1;
  if (/(compliance|resp|tcpa|regulation)/i.test(low) && /\.(ts|tsx|py)$/.test(rp)) return 1;

  if (rp.startsWith("apps/api/src/") && rp.endsWith(".ts")) return 2;
  if (rp.startsWith("apps/web/src/") && /\.(ts|tsx)$/.test(rp)) return 2;
  if (rp.startsWith("apps/api/test/") && rp.endsWith(".ts")) return 2;
  if (rp.startsWith("apps/api/scripts/") && rp.endsWith(".mjs")) return 2;
  if (rp.startsWith("scripts/") && rp.endsWith(".py")) return 2;
  if (rp.startsWith("tests/") && rp.endsWith(".py")) return 2;

  if (/\.(ts|tsx|js|mjs|cjs|py|sql)$/.test(rp)) return 3;
  if (/\.(config)\.(js|ts|mjs|cjs)$/.test(rp)) return 3;
  if (rp.endsWith(".css") && /styles?/.test(rp)) return 3;

  return 0;
}

// Recursive walk
function* walk(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const name = entry.name;
      if (
        ["node_modules", ".git", "dist", "build", ".next", "coverage", "output"].includes(
          name,
        )
      )
        continue;
      yield* walk(full);
    } else {
      yield full;
    }
  }
}

// File header checks
function hasFileHeader(lines, ext) {
  const scan = Math.min(lines.length, 30);
  const text = lines.slice(0, scan).join("\n");
  if (ext === ".sql") {
    return /--\s*@file/i.test(text) || /--\s*@purpose/i.test(text);
  }
  if (ext === ".py") {
    const head = lines.slice(0, 20).join("\n");
    return /(@file|@purpose)/i.test(head);
  }
  const head = lines.slice(0, 25).join("\n");
  return /(@file|@purpose)/i.test(head);
}

// TS/JS export analysis
function analyzeTsExports(content, isIndex) {
  if (isIndex) return [];
  const exports = [];
  const regex =
    /(\/\*\*[\s\S]*?\*\/\s*)|(export\s+(?:default\s+)?(?:async\s+)?(?:function\*|class|interface|type|const|let|var)\s+([A-Za-z0-9_$]+))/g;
  let m;
  let lastJSDocEnd = -1;
  let lastWasJSDoc = false;

  while ((m = regex.exec(content)) !== null) {
    if (m[1]) {
      lastWasJSDoc = true;
      lastJSDocEnd = m.index + m[1].length;
    } else if (m[2]) {
      const name = m[3];
      const start = m.index;
      const sliceStart = lastJSDocEnd < 0 ? 0 : lastJSDocEnd;
      const between = content.slice(sliceStart, start);
      const newlineCount = (between.match(/\n/g) || []).length;
      const onlyWhitespace = /^[\s\n]*$/.test(between);
      const hasDoc = lastWasJSDoc && onlyWhitespace && newlineCount <= 2;
      exports.push({ name, hasDoc, line: content.slice(0, start).split("\n").length });
      lastWasJSDoc = false;
      lastJSDocEnd = -1;
    }
  }
  return exports;
}

// Python analysis
function analyzePython(content) {
  const lines = content.split("\n");
  const publicFunctions = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const match = line.match(/^def\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/);
    if (match && !match[1].startsWith("_")) {
      let j = i + 1;
      while (j < lines.length && lines[j].trim() === "") j++;
      const next = (lines[j] || "").trim();
      const hasDocstring = next.startsWith('"""') || next.startsWith("'''");
      publicFunctions.push({ name: match[1], line: i + 1, hasDocstring });
    }
    i++;
  }
  return publicFunctions;
}

// Bare marker detection
function findBareMarkers(content, commentPrefixes) {
  const markers = [];
  const escaped = commentPrefixes.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pattern = `(?:${escaped.join("|")})\\s*(TODO|FIXME|HACK|REVIEW|COMPLIANCE)(?!\\[)`;
  const regex = new RegExp(pattern, "gi");
  let m;
  while ((m = regex.exec(content)) !== null) {
    const lineNum = content.slice(0, m.index).split("\n").length;
    markers.push({ raw: m[0], kind: m[1], line: lineNum });
  }
  return markers;
}

// Main audit
const stats = {
  1: { files: 0, missingHeader: 0, missingExportDoc: 0, missingFnDoc: 0, bareMarkers: 0 },
  2: { files: 0, missingHeader: 0, missingExportDoc: 0, missingFnDoc: 0, bareMarkers: 0 },
  3: { files: 0, missingHeader: 0, missingExportDoc: 0, missingFnDoc: 0, bareMarkers: 0 },
};

const fileReports = [];
const allBareMarkers = [];

for (const fullPath of walk(ROOT)) {
  const rel = path.relative(ROOT, fullPath).replace(/\\/g, "/");
  const tier = classifyTier(rel);
  if (tier === 0) continue;

  const ext = path.extname(fullPath);
  const content = fs.readFileSync(fullPath, "utf-8");
  const lines = content.split("\n");
  const base = path.basename(fullPath);
  const isIndex = /^index\.(ts|tsx|js|mjs)$/.test(base);

  const report = { rel, tier, issues: [] };
  stats[tier].files++;

  const headerOk = hasFileHeader(lines, ext);
  if (!headerOk) {
    report.issues.push("missing file header");
    stats[tier].missingHeader++;
  }

  if (/\.(ts|tsx|js|mjs)$/.test(ext) && !isIndex) {
    const exports = analyzeTsExports(content, isIndex);
    const undocumented = exports.filter((e) => !e.hasDoc);
    if (undocumented.length > 0) {
      report.issues.push(`undocumented exports: ${undocumented.map((e) => e.name).join(", ")}`);
      stats[tier].missingExportDoc += undocumented.length;
    }
  }

  if (ext === ".py") {
    const fns = analyzePython(content);
    const undocumented = fns.filter((f) => !f.hasDocstring);
    if (undocumented.length > 0) {
      report.issues.push(
        `undocumented public functions: ${undocumented.map((f) => f.name).join(", ")}`,
      );
      stats[tier].missingFnDoc += undocumented.length;
    }
  }

  let prefixes = ["//"];
  if (ext === ".py") prefixes = ["#"];
  if (ext === ".sql") prefixes = ["--"];
  const bares = findBareMarkers(content, prefixes);
  if (bares.length > 0) {
    stats[tier].bareMarkers += bares.length;
    bares.forEach((b) => allBareMarkers.push({ ...b, file: rel }));
  }

  if (report.issues.length > 0 || bares.length > 0) {
    fileReports.push(report);
  }
}

// Console report
log("");
info("═══════════════════════════════════════════════════════════════");
info("  ZERO-ASSUMPTION DOCUMENTATION AUDIT");
info(`  Date: ${TODAY}  |  Root: ${ROOT}`);
info("═══════════════════════════════════════════════════════════════");
log("");

const tierNames = { 1: "Tier 1 (Critical)", 2: "Tier 2 (Baseline)", 3: "Tier 3 (Incremental)" };

for (const t of [1, 2, 3]) {
  const s = stats[t];
  info(`--- ${tierNames[t]} ---`);
  log(`  Files scanned:       ${s.files}`);
  if (s.missingHeader > 0) err(`  Missing headers:     ${s.missingHeader}`);
  else ok(`  Missing headers:     ${s.missingHeader}`);
  if (s.missingExportDoc > 0) err(`  Undocumented exports:${s.missingExportDoc}`);
  else ok(`  Undocumented exports:${s.missingExportDoc}`);
  if (s.missingFnDoc > 0) err(`  Undocumented fns:    ${s.missingFnDoc}`);
  else ok(`  Undocumented fns:    ${s.missingFnDoc}`);
  if (s.bareMarkers > 0) warn(`  Bare markers:        ${s.bareMarkers}`);
  else ok(`  Bare markers:        ${s.bareMarkers}`);
  log("");
}

if (allBareMarkers.length > 0) {
  warn("--- Bare Markers (must use TODO[ISSUE-ID]: format) ---");
  for (const b of allBareMarkers.slice(0, 30)) {
    warn(`  ${b.file}:${b.line}  → ${b.raw.trim()}`);
  }
  if (allBareMarkers.length > 30) warn(`  ... and ${allBareMarkers.length - 30} more`);
  log("");
}

if (fileReports.length === 0) {
  ok("✅ No issues found. All tracked files meet Zero-Assumption standards.");
} else {
  const t1Issues = fileReports.filter((r) => r.tier === 1 && r.issues.some((i) => !i.includes("bare")));
  if (t1Issues.length > 0) err(`❌ ${t1Issues.length} Tier 1 files require immediate attention.`);
  const t2Issues = fileReports.filter((r) => r.tier === 2);
  if (t2Issues.length > 0) warn(`⚠️  ${t2Issues.length} Tier 2 files have gaps to close.`);
}

log("");

// Markdown report
let md = `# Documentation Audit — ${TODAY}\n\n`;
md += `Generated by \`scripts/audit-documentation.mjs\`\n\n`;
md += `## Summary by Tier\n\n`;
md += `| Tier | Files | Missing Headers | Undocumented Exports | Undocumented Functions | Bare Markers |\n`;
md += `|------|-------|---------------|----------------------|------------------------|--------------|\n`;
for (const t of [1, 2, 3]) {
  const s = stats[t];
  md += `| ${tierNames[t]} | ${s.files} | ${s.missingHeader} | ${s.missingExportDoc} | ${s.missingFnDoc} | ${s.bareMarkers} |\n`;
}

md += `\n## Tier 1 Files Requiring Immediate Attention\n\n`;
const t1Files = fileReports.filter((r) => r.tier === 1);
if (t1Files.length === 0) {
  md += `None — all Tier 1 files pass.\n`;
} else {
  for (const r of t1Files) {
    md += `### \`${r.rel}\`\n`;
    for (const issue of r.issues) md += `- ${issue}\n`;
    md += `\n`;
  }
}

md += `\n## Tier 2 Files with Gaps\n\n`;
const t2Files = fileReports.filter((r) => r.tier === 2);
if (t2Files.length === 0) {
  md += `None — all Tier 2 files pass.\n`;
} else {
  for (const r of t2Files) {
    md += `### \`${r.rel}\`\n`;
    for (const issue of r.issues) md += `- ${issue}\n`;
    md += `\n`;
  }
}

md += `\n## Tier 3 Files with Issues\n\n`;
const t3Files = fileReports.filter((r) => r.tier === 3);
if (t3Files.length === 0) {
  md += `None.\n`;
} else {
  for (const r of t3Files.slice(0, 20)) {
    md += `- **\`${r.rel}\`** — ${r.issues.join("; ")}\n`;
  }
  if (t3Files.length > 20) md += `- ... and ${t3Files.length - 20} more\n`;
}

md += `\n## Bare Markers (Non-Compliant TODO/FIXME/HACK/etc.)\n\n`;
if (allBareMarkers.length === 0) {
  md += `All markers follow the bracketed prefix standard.\n`;
} else {
  md += `| File | Line | Marker |\n`;
  md += `|------|------|--------|\n`;
  for (const b of allBareMarkers) {
    md += `| ${b.file} | ${b.line} | ${b.raw.trim().replace(/\|/g, "\\|")} |\n`;
  }
}

md += `\n---\n`;
md += `*Next steps: Run this audit weekly. Elevate Tier 2 files to full docs as they are edited. Fix Tier 1 gaps before the next release.*\n`;

const outPath = path.join(MEMORY_BANK, `documentation-audit-${TODAY}.md`);
fs.mkdirSync(MEMORY_BANK, { recursive: true });
fs.writeFileSync(outPath, md, "utf-8");

ok(`Report written to: ${outPath}`);

const t1Fails = stats[1].missingHeader + stats[1].missingExportDoc + stats[1].missingFnDoc;
process.exit(t1Fails > 0 ? 1 : 0);
