#!/usr/bin/env node
/**
 * inline.mjs - fold local modules into a single HTML page, so it opens with a double-click.
 *
 *   node inline.mjs <page.html> [--out <page.html>]
 *
 * Browsers refuse to load separate module files from disk. This copies every module that the page imports by
 * relative path (./cinematic/...) into the page's own script as readable code. Imports by name ("three",
 * "three/addons/...") stay as they are and keep using the import map. Without --out, the page is rewritten in
 * place, so keep a copy if you want to go on editing the separate files.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2), outAt = args.indexOf('--out');
const out = outAt >= 0 ? args.splice(outAt, 2)[1] : null, page = args[0];
if (!page) { console.log(readFileSync(new URL(import.meta.url), 'utf8').match(/\/\*\*([\s\S]*?)\*\//)[1].replace(/^ \* ?/gm, '')); process.exit(0); }
const fail = (text) => { console.error(`inline: ${text}`); process.exit(1); };

const IMPORT = /(?<=^|;)[ \t]*import\s*(?:([\w$]+)\s*,?\s*)?(?:\*\s*as\s+([\w$]+)|\{([^}]*)\})?\s*(?:from\s*)?(['"])([^'"\n]+)\4[ \t]*;?/gm;
const names = (list = '') => list.split(',').map((s) => s.replace(/\/\/.*$/gm, '').trim()).filter(Boolean).map((s) => s.split(/\s+as\s+/));

/** Turn imports into: outside packages (hoisted, one namespace each) and local files (inlined once). */
function convert(code, folder, state, isPage) {
  let head = '';
  const body = code.replace(IMPORT, (whole, main, all, list, _, from) => {
    if (isPage && !localFile(from, folder, state)) return whole;
    const space = resolve(from, folder, state);
    if (main) head += `const ${main} = ${space}.default;\n`;
    if (all) head += `const ${all} = ${space};\n`;
    if (list !== undefined && names(list).length) head += `const { ${names(list).map(([a, b]) => (b ? `${a}: ${b}` : a)).join(', ')} } = ${space};\n`;
    return '';
  });
  const bare = body.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  if (/\bimport\b[^;'"()]*['"]\.{0,2}\//.test(bare)) fail(`an import in ${isPage ? 'the page' : folder} could not be read. Put each import on its own line.`);
  if (/\bimport\s*\(\s*['"`]\.{0,2}\//.test(bare)) fail(`a dynamic import("./...") in ${isPage ? 'the page' : folder} cannot be folded in. Use a normal import.`);
  if (/import\.meta\.url/.test(body)) console.warn('inline: import.meta.url is used. Images and data files loaded that way are blocked when a page is opened from disk; embed them as data: URLs.');
  return { head, body };
}
/** The file behind an import, or null for a package. The import map may point a name at a local file. */
function localFile(from, folder, state) {
  if (/^\.{0,2}\//.test(from)) return path.resolve(folder, from);
  const mapped = state.map[from];
  return mapped && /^\.{0,2}\//.test(mapped) ? path.resolve(state.root, mapped) : null;
}
function resolve(from, folder, state) {
  const file = localFile(from, folder, state);
  return file ? include(file, state) : outside(from, state);
}
function outside(from, state) {
  if (!state.packages.has(from)) state.packages.set(from, `$pkg${state.packages.size}`);
  return state.packages.get(from);
}
function include(file, state) {
  if (state.files.has(file)) return state.files.get(file) ?? fail(`${path.basename(file)} imports itself in a circle.`);
  state.files.set(file, null);
  let source;
  try { source = readFileSync(file, 'utf8'); } catch { fail(`cannot find ${file}`); }
  const exported = [];
  const { head, body } = convert(source, path.dirname(file), state, false);
  const code = body
    .replace(/^export\s*\{([^}]*)\}\s*from\s*(['"])([^'"\n]+)\2\s*;?/gm, (_, list, q, from) => {
      const space = resolve(from, path.dirname(file), state);
      exported.push(...names(list).map(([a, b]) => `${b ?? a}: ${space}.${a}`)); return '';
    })
    .replace(/^export\s+default\s+/gm, () => { exported.push('default: $default'); return 'const $default = '; })
    .replace(/^export\s+((?:async\s+)?function\*?|class|const|let|var)\s+([\w$]+)/gm, (_, kind, name) => { exported.push(name); return `${kind} ${name}`; })
    .replace(/^export\s*\{([^}]*)\}\s*;?/gm, (_, list) => { exported.push(...names(list).map(([a, b]) => (b ? `${b}: ${a}` : a))); return ''; });
  if (/^export\s/m.test(code)) fail(`${path.basename(file)} uses an export form this tool does not know.`);
  const space = `$${path.basename(file).replace(/\.\w+$/, '').replace(/\W+(\w)/g, (_, c) => c.toUpperCase())}${state.files.size}`;
  state.files.set(file, space);
  state.code.push(`// ==================== ${path.basename(file)} ====================\nconst ${space} = (() => {\n${head}${code.trim()}\nreturn { ${exported.join(', ')} };\n})();\n`);
  return space;
}

const html = readFileSync(page, 'utf8'), folder = path.dirname(path.resolve(page));
let map = {};
try { map = JSON.parse(html.match(/<script[^>]*importmap[^>]*>([\s\S]*?)<\/script>/i)?.[1] ?? '{}').imports ?? {}; } catch { fail('the import map is not valid JSON.'); }
let scripts = 0;
const result = html.replace(/<script\b([^>]*\btype=["']?module["']?[^>]*)>([\s\S]*?)<\/script>/gi, (whole, attributes, inner) => {
  const src = attributes.match(/\bsrc=["']?([^"'\s>]+)/)?.[1];
  if (src && /^(https?:)?\/\//.test(src)) return whole;
  const file = src && path.resolve(folder, src), state = { packages: new Map(), files: new Map(), code: [], map, root: folder };
  const { head, body } = convert(src ? readFileSync(file, 'utf8') : inner, src ? path.dirname(file) : folder, state, true);
  if (!state.code.length && !src) return whole;
  scripts++;
  const hoisted = [...state.packages].map(([from, space]) => `import * as ${space} from '${from}';\n`).join('');
  const kit = `${hoisted}${state.code.join('\n')}\n// ==================== this page ====================\n${head}`;
  const clean = attributes.replace(/\s*\bsrc=["']?[^"'\s>]+["']?/, '');
  // The page's own package imports may stay below: imports are hoisted by the browser anyway.
  return `<script${clean}>\n${`${kit}${body}`.replace(/<\/script/gi, '<\\/script')}</script>`;
});
if (!scripts) { console.log('inline: this page imports no local modules, so there is nothing to do.'); process.exit(0); }
writeFileSync(out ?? page, result);
console.log(`inline: wrote ${out ?? page} (${Math.round(result.length / 1024)} KB). Check it with: look.mjs ${out ?? page} --disk`);
