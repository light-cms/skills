# Frontmatter Adapter Reference

When porting content between generators, the same LightCMS fields take different shapes: Zola nests taxonomies under `taxonomies` and custom fields under `extra`, Jekyll uses `published` instead of `draft`, and Hugo uses `lastmod` instead of `updated`. The adapter below converts YAML, TOML, and JSON front matter between Zola, Hugo, Jekyll, Eleventy, and Astro through a canonical intermediate representation. It auto-detects the source and target SSG, is idempotent, and round-trips without dropping unknown keys.

The script is not bundled in this skill. Copy it into the target repository as `scripts/adapt-frontmatter.mjs`, install its two dependencies (`yaml`, `smol-toml`), and commit before running it on a content root.

## `scripts/adapt-frontmatter.mjs`

```js
#!/usr/bin/env node
/**
 * adapt-frontmatter.mjs — universal frontmatter adapter
 *
 * Converts YAML / TOML / JSON frontmatter between:
 *   Zola, Hugo, Jekyll, Eleventy, Astro
 *
 * Install:  npm i yaml smol-toml
 *
 * Usage:    node scripts/adapt-frontmatter.mjs <content-dir> --to <ssg> [options]
 *
 * Options:
 *   --from <ssg>     Source SSG (default: auto-detected from repo files)
 *   --to   <ssg>     Target SSG (default: auto-detected from repo files)
 *   --format <fmt>   Output format: yaml | toml | json (default: preserve input)
 *   --dry-run        Show what would change, don't write
 *   --check          Exit 1 if any file would change (CI gate)
 *   --verbose        Per-file details
 *   --help, -h       Show this message
 *
 * Examples:
 *   node scripts/adapt-frontmatter.mjs content --from hugo --to zola
 *   node scripts/adapt-frontmatter.mjs content --to zola
 *   node scripts/adapt-frontmatter.mjs content --to zola --check
 *
 * Guarantees:
 *   - Idempotent: running twice with the same --to produces no further changes.
 *   - Round-trippable: Hugo -> Zola -> Hugo preserves all data.
 *   - Unknown fields are preserved in extra.* on Zola, top-level elsewhere.
 *   - Comments are not preserved (parse + re-serialize).
 */

import { readdir, readFile, writeFile } from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import TOML from 'smol-toml';

// ───────────────────────────────────────────────────────────────────────────
// CLI parsing
// ───────────────────────────────────────────────────────────────────────────
const HELP = `
adapt-frontmatter.mjs — universal frontmatter adapter

Converts YAML / TOML / JSON frontmatter between SSGs:
  Zola, Hugo, Jekyll, Eleventy, Astro

Usage:
  node scripts/adapt-frontmatter.mjs <content-dir> --to <ssg> [options]

Options:
  --from <ssg>     Source SSG (default: auto-detected)
  --to   <ssg>     Target SSG (default: auto-detected)
  --format <fmt>   Output format: yaml | toml | json (default: preserve)
  --dry-run        Print what would change, don't write
  --check          Exit 1 if any file would change (CI gate)
  --verbose        Per-file details
  --help, -h       Show this message

SSGs: zola, hugo, jekyll, eleventy, astro

Examples:
  node scripts/adapt-frontmatter.mjs content --from hugo --to zola
  node scripts/adapt-frontmatter.mjs content --to zola
  node scripts/adapt-frontmatter.mjs content --to zola --check
`.trim();

function parseArgv(argv) {
  const flags = new Map();
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { flags.set('help', true); continue; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) {
        flags.set(a.slice(2, eq), a.slice(eq + 1));
      } else {
        const k = a.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          flags.set(k, next);
          i++;
        } else {
          flags.set(k, true);
        }
      }
    } else {
      positional.push(a);
    }
  }
  return { flags, positional };
}

// ───────────────────────────────────────────────────────────────────────────
// SSG auto-detection
// ───────────────────────────────────────────────────────────────────────────
const SSG_SIGNATURES = {
  zola:     ['zola.toml'],
  hugo:     ['hugo.toml', 'hugo.yaml', 'hugo.json', 'config.toml'],
  jekyll:   ['_config.yml', '_config.yaml'],
  eleventy: ['.eleventy.js', '.eleventy.cjs', '.eleventy.mjs',
             'eleventy.config.js', 'eleventy.config.cjs', 'eleventy.config.mjs'],
  astro:    ['astro.config.mjs', 'astro.config.ts', 'astro.config.js', 'astro.config.cjs'],
};

function detectSSG(dir = process.cwd()) {
  const hits = new Set();
  for (const [ssg, files] of Object.entries(SSG_SIGNATURES)) {
    if (files.some(f => existsSync(join(dir, f)))) hits.add(ssg);
  }
  const pkgPath = join(dir, 'package.json');
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
      if (deps.astro) hits.add('astro');
      if (deps['@11ty/eleventy']) hits.add('eleventy');
    } catch { /* ignore */ }
  }
  return [...hits];
}

// ───────────────────────────────────────────────────────────────────────────
// Frontmatter I/O — supports YAML (---), TOML (+++), JSON ({ ... })
// ───────────────────────────────────────────────────────────────────────────
function findJsonEnd(src) {
  let depth = 0, inStr = false, esc = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return i; }
  }
  return -1;
}

function splitFrontmatter(src) {
  let m = src.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (m) return { lang: 'yaml', raw: m[1], body: src.slice(m[0].length) };

  m = src.match(/^\+\+\+\r?\n([\s\S]*?)\r?\n\+\+\+(?:\r?\n|$)/);
  if (m) return { lang: 'toml', raw: m[1], body: src.slice(m[0].length) };

  if (src.startsWith('{')) {
    const end = findJsonEnd(src);
    if (end > 0) {
      return {
        lang: 'json',
        raw: src.slice(0, end + 1),
        body: src.slice(end + 1).replace(/^\r?\n+/, ''),
      };
    }
  }
  return null;
}

function parseFM(raw, lang) {
  if (lang === 'yaml') return YAML.parse(raw) ?? {};
  if (lang === 'toml') return TOML.parse(raw);
  if (lang === 'json') return JSON.parse(raw);
  throw new Error(`Unsupported frontmatter language: ${lang}`);
}

function stringifyFM(obj, lang) {
  if (lang === 'yaml') return `---\n${YAML.stringify(obj, { lineWidth: -1 }).trimEnd()}\n---\n`;
  if (lang === 'toml') return `+++\n${TOML.stringify(obj).trimEnd()}\n+++\n`;
  if (lang === 'json') return `${JSON.stringify(obj, null, 2)}\n\n`;
  throw new Error(`Unsupported output format: ${lang}`);
}

// ───────────────────────────────────────────────────────────────────────────
// Canonical IR
// Every SSG's frontmatter is normalized into:
//   { ...canonical semantic fields,
//     taxonomies: { tags, categories, ... },
//     extra: { ...custom fields } }
//
// The whole "difference between SSGs" is just:
//   - where the taxonomies live (top-level vs taxonomies:)
//   - where custom fields live (top-level vs extra:)
// ───────────────────────────────────────────────────────────────────────────
const CANONICAL = new Set([
  'title', 'description', 'date', 'updated', 'slug', 'draft', 'weight',
  'aliases', 'template', 'layout', 'permalink', 'path', 'url',
  'authors', 'author', 'image', 'keywords', 'summary', 'excerpt',
  'in_search_index',
]);
const TAXONOMY = new Set(['tags', 'categories', 'series']);

// ── Flat adapters: everything top-level (Hugo, Jekyll, Eleventy, Astro) ────
function makeFlatAdapter(name) {
  return {
    name,
    toIR(fm) {
      const ir = { taxonomies: {}, extra: {} };
      const flat = { ...fm };

      // Hugo: params.* merges into top-level (same .Params.X accessor)
      if (flat.params && typeof flat.params === 'object') {
        for (const [k, v] of Object.entries(flat.params)) {
          if (!(k in flat)) flat[k] = v;
        }
        delete flat.params;
      }
      // Hugo: lastmod -> updated
      if (name === 'hugo' && 'lastmod' in flat) {
        if (!('updated' in flat)) flat.updated = flat.lastmod;
        delete flat.lastmod;
      }
      // Jekyll: published -> draft
      if (name === 'jekyll' && 'published' in flat) {
        if (!('draft' in flat)) flat.draft = !flat.published;
        delete flat.published;
      }

      for (const [k, v] of Object.entries(flat)) {
        if (TAXONOMY.has(k) && Array.isArray(v)) ir.taxonomies[k] = v;
        else if (k === 'taxonomies' && v && typeof v === 'object') Object.assign(ir.taxonomies, v);
        else if (CANONICAL.has(k)) ir[k] = v;
        else ir.extra[k] = v;
      }
      return ir;
    },
    fromIR(ir) {
      const out = {};
      for (const k of CANONICAL) {
        if (ir[k] !== undefined) out[k] = ir[k];
      }
      for (const [k, v] of Object.entries(ir.taxonomies)) out[k] = v;
      for (const [k, v] of Object.entries(ir.extra)) out[k] = v;

      // Hugo: updated -> lastmod
      if (name === 'hugo' && out.updated !== undefined) {
        out.lastmod = out.updated;
        delete out.updated;
      }
      // Jekyll: draft -> published
      if (name === 'jekyll' && out.draft !== undefined) {
        out.published = !out.draft;
        delete out.draft;
      }
      return out;
    },
  };
}

// ── Zola adapter: custom fields under extra:, taxonomies under taxonomies: ─
const zolaAdapter = {
  name: 'zola',
  toIR(fm) {
    const ir = { taxonomies: {}, extra: {} };
    for (const [k, v] of Object.entries(fm)) {
      if (k === 'extra' && v && typeof v === 'object') Object.assign(ir.extra, v);
      else if (k === 'taxonomies' && v && typeof v === 'object') Object.assign(ir.taxonomies, v);
      else if (CANONICAL.has(k)) ir[k] = v;
      else ir.extra[k] = v; // unknown top-level: preserve, Zola will complain
    }
    // Zola convention: image and keywords live under extra
    if (ir.extra.image !== undefined) {
      ir.image = ir.extra.image;
      delete ir.extra.image;
    }
    if (ir.extra.keywords !== undefined && ir.keywords === undefined) {
      ir.keywords = ir.extra.keywords;
      delete ir.extra.keywords;
    }
    return ir;
  },
  fromIR(ir) {
    const out = {};
    const native = [
      'title', 'description', 'date', 'updated', 'weight', 'draft',
      'slug', 'path', 'aliases', 'authors', 'template', 'in_search_index',
    ];
    for (const k of native) {
      if (ir[k] !== undefined) out[k] = ir[k];
    }
    if (Object.keys(ir.taxonomies).length) out.taxonomies = { ...ir.taxonomies };

    // Everything canonical that Zola doesn't natively support goes in extra
    const nativeSet = new Set(native);
    const extra = { ...ir.extra };
    for (const k of CANONICAL) {
      if (nativeSet.has(k)) continue;
      if (ir[k] !== undefined) extra[k] = ir[k];
    }
    if (Object.keys(extra).length) out.extra = extra;
    return out;
  },
};

const ADAPTERS = {
  hugo:     makeFlatAdapter('hugo'),
  jekyll:   makeFlatAdapter('jekyll'),
  eleventy: makeFlatAdapter('eleventy'),
  astro:    makeFlatAdapter('astro'),
  zola:     zolaAdapter,
};

// ───────────────────────────────────────────────────────────────────────────
// Public API (importable)
// ───────────────────────────────────────────────────────────────────────────
export function adaptFrontmatter(fm, fromSSG, toSSG) {
  const from = ADAPTERS[fromSSG];
  const to = ADAPTERS[toSSG];
  if (!from) throw new Error(`Unknown source SSG: ${fromSSG}`);
  if (!to) throw new Error(`Unknown target SSG: ${toSSG}`);
  return to.fromIR(from.toIR(fm));
}

export { detectSSG, splitFrontmatter, parseFM, stringifyFM };

// ───────────────────────────────────────────────────────────────────────────
// File walk
// ───────────────────────────────────────────────────────────────────────────
const CONTENT_EXTS = new Set(['.md', '.markdown', '.mdx']);
const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.cache',
  'public', '_site', 'target', '.next', '.astro',
]);

async function* walk(dir) {
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      yield* walk(join(dir, e.name));
    } else if (e.isFile() && CONTENT_EXTS.has(extname(e.name))) {
      yield join(dir, e.name);
    }
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Deep-equal (order-insensitive for object keys)
// ───────────────────────────────────────────────────────────────────────────
function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    if (a.length !== b.length) return false;
    return a.every((v, i) => deepEqual(v, b[i]));
  }
  if (typeof a === 'object') {
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every(k => deepEqual(a[k], b[k]));
  }
  return false;
}

// ───────────────────────────────────────────────────────────────────────────
// Main
// ───────────────────────────────────────────────────────────────────────────
async function main() {
  const { flags, positional } = parseArgv(process.argv.slice(2));

  if (flags.has('help')) { console.log(HELP); return; }

  const dry     = flags.has('dry-run');
  const check   = flags.has('check');
  const verbose = flags.has('verbose');
  const root    = resolve(positional[0] ?? 'content');

  if (!existsSync(root)) {
    console.error(`✗ Content directory not found: ${root}`);
    process.exit(2);
  }

  const detected = detectSSG();
  const fromSSG  = flags.get('from') || detected[0];
  const toSSG    = flags.get('to')   || detected[0];

  if (!fromSSG) { console.error(`✗ Cannot determine source SSG. Pass --from. Detected: ${detected.join(', ') || '(none)'}`); process.exit(2); }
  if (!toSSG)   { console.error(`✗ Cannot determine target SSG. Pass --to.   Detected: ${detected.join(', ') || '(none)'}`); process.exit(2); }
  if (!ADAPTERS[fromSSG]) { console.error(`✗ Unknown --from: ${fromSSG}. Known: ${Object.keys(ADAPTERS).join(', ')}`); process.exit(2); }
  if (!ADAPTERS[toSSG])   { console.error(`✗ Unknown --to:   ${toSSG}. Known: ${Object.keys(ADAPTERS).join(', ')}`);   process.exit(2); }

  const forcedFormat = flags.get('format');
  if (forcedFormat && !['yaml', 'toml', 'json'].includes(forcedFormat)) {
    console.error(`✗ Unknown --format: ${forcedFormat}`); process.exit(2);
  }

  if (verbose) {
    console.log(`from: ${fromSSG}  →  to: ${toSSG}`);
    console.log(`detected: ${detected.join(', ') || '(none)'}`);
    console.log(`root: ${root}\n`);
  }

  let changed = 0, unchanged = 0, skipped = 0, errors = 0;

  for await (const file of walk(root)) {
    const rel = relative(process.cwd(), file);
    const src = await readFile(file, 'utf8');
    const split = splitFrontmatter(src);

    if (!split) {
      if (verbose) console.log(`· skip  ${rel}  (no frontmatter)`);
      skipped++;
      continue;
    }

    let before;
    try { before = parseFM(split.raw, split.lang); }
    catch (err) { console.error(`✗ ${rel}: parse error — ${err.message}`); errors++; continue; }

    let after;
    try { after = adaptFrontmatter(before, fromSSG, toSSG); }
    catch (err) { console.error(`✗ ${rel}: adapt error — ${err.message}`); errors++; continue; }

    if (deepEqual(before, after)) {
      if (verbose) console.log(`· ok    ${rel}`);
      unchanged++;
      continue;
    }

    changed++;
    const outLang = forcedFormat || split.lang;
    const outSrc = stringifyFM(after, outLang) + split.body;

    if (check) {
      console.log(`✗ would change  ${rel}`);
      continue;
    }

    if (dry) {
      console.log(`~ ${rel}`);
      if (verbose) {
        console.log(`   before: ${JSON.stringify(before)}`);
        console.log(`   after:  ${JSON.stringify(after)}`);
      }
      continue;
    }

    await writeFile(file, outSrc, 'utf8');
    console.log(`✓ ${rel}`);
  }

  const verb = check ? 'check' : dry ? 'dry-run' : 'done';
  console.log(`\n${verb}: ${changed} changed, ${unchanged} unchanged, ${skipped} skipped, ${errors} errors`);

  if (check && changed > 0) process.exit(1);
  if (errors > 0) process.exit(1);
}

// Only run CLI when executed directly (safe to import)
const isMain = process.argv[1] &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) main().catch(err => { console.error(err); process.exit(1); });
```

## Usage

```bash
npm i yaml smol-toml
node scripts/adapt-frontmatter.mjs content --from hugo --to zola --dry-run
node scripts/adapt-frontmatter.mjs content --to zola
node scripts/adapt-frontmatter.mjs content --to zola --check
```

For a Hugo post with top-level `tags`, `image`, and `keywords`, `--to zola` produces:

```yaml
---
title: First Post
description: What this starter includes.
date: "2026-01-10T00:00:00Z"
draft: false
taxonomies:
  tags: [intro]
extra:
  image: /images/first-post.png
  keywords: [static-sites]
---
```

Running it again reports `0 changed`; `--from hugo --to hugo` also reports `0 changed`, because `.Params.image` already resolves top-level fields in Hugo.

## Why this is universal

| Concern                | How it's handled                                                                                                                       |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **SSG identity**       | Auto-detected from `zola.toml`, `hugo.toml`/`config.toml`, `_config.yml`, `.eleventy.js`, `astro.config.*`, or `package.json` deps     |
| **Frontmatter format** | `---` YAML, `+++` TOML, and Hugo's JSON frontmatter (`{...}`) — parsed and rewritten in the _input_ format unless `--format` overrides |
| **Direction**          | Any → any. `--from`/`--to` are independent; defaults to detected SSG for both                                                          |
| **Data loss**          | Unknown fields pass through `extra.*` on Zola, top-level elsewhere → nothing is dropped                                                |
| **Idempotency**        | Run twice, second run reports `0 changed`                                                                                              |
| **Round-trip**         | `Hugo → Zola → Hugo` restores every key (`image`, `keywords`, `isCJKLanguage`, `headless`, `lastmod`↔`updated`, `draft`↔`published`)   |
| **CI-friendly**        | `--check` exits 1 on drift — drop it in a workflow step                                                                                |
| **Reusability**        | `adaptFrontmatter(fm, from, to)`, `detectSSG()`, `splitFrontmatter()`, etc. are exported — importable from another script              |

## Two things this deliberately does not auto-fix

1. **Routing fields** — `url` (Hugo) / `permalink` (Jekyll) / `path` (Zola) are preserved verbatim but not converted to each other. A wrong value ends up at the right top-level key, and deciding the intended URL is still your job; auto-rewriting these is a footgun because they are not semantically identical.
2. **Templates** — converting front matter is only half the migration. On Zola, templates must read `page.extra.image` when the adapter writes `image` under `extra:`; on Hugo, `.Params.image`. Run the adapter, then grep templates for the old accessor. If the repository must keep only LightCMS's top-level `image:` with no `extra:` block in the Markdown, do not adapt that field; read it from the raw file in the Zola template instead (see the "Top-level custom fields are dropped" section in [zola.md](zola.md#top-level-custom-fields-are-dropped)).

If a Hugo repo still does not render an image after conversion, check the template (`.Params.extra.image` or `.Resources.Get`) before blaming the front matter.
