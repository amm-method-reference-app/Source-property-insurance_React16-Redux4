'use strict';

/**
 * Line counter for this project. Run with `npm run loc`.
 *
 * Reports, per category, two figures:
 *   - physical: every line in the file
 *   - code:     nonblank lines that are not comment-only
 *
 * Comment policy (JavaScript and CSS): a line whose trimmed text starts with `//`, or lies wholly
 * inside a `/* ... *\/` block (including the opening and closing lines), is a comment-only line.
 * Code that shares a line with a trailing comment still counts. Strings containing comment
 * markers are not parsed; this is a line-level heuristic, not a parser, and is stated as such.
 * SQL comments (`--`) and HTML comments are handled the same way.
 *
 * Excluded: node_modules, dist, data, logs, docs, coverage, the e2e evidence directory and any
 * `_previous-scaffold` folder. Generated and binary files are never read.
 *
 * Categories:
 *   app      server/, client/src/, scripts/        (application source)
 *   tests    tests/server/, tests/client/, tests/e2e/ (test source)
 *   design   client/index.html, client/src/styles/  (markup and CSS, counted separately)
 *   sql      server/db/schema.sql and other .sql files
 *   config   JSON, .babelrc, webpack/jest config, .env.example, .gitignore, shell/batch scripts
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const EXCLUDED_DIRS = new Set(['node_modules', 'dist', 'data', 'logs', 'docs', 'screen', 'coverage', '.git', '_previous-scaffold']);
const TARGET_MIN = 8500;
const TARGET_MAX = 11500;

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!EXCLUDED_DIRS.has(entry.name)) walk(path.join(dir, entry.name), out);
    } else if (entry.isFile()) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

/** Counts physical and code lines in a JS, CSS, SQL or HTML file using the comment policy above. */
function countFile(file) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  let physical = 0;
  let code = 0;
  let inBlock = false;
  for (const raw of lines) {
    physical += 1;
    const line = raw.trim();
    if (inBlock) {
      if (line.includes('*/') || line.includes('-->')) {
        inBlock = false;
        const after = line.slice(Math.max(line.indexOf('*/') + 2, line.indexOf('-->') + 3));
        if (after.trim() && !after.trim().startsWith('//') && !after.trim().startsWith('--')) code += 1;
      }
      continue;
    }
    if (line === '') continue;
    if (line.startsWith('//') || line.startsWith('--')) continue;
    if (line.startsWith('/*') || line.startsWith('<!--')) {
      const close = line.startsWith('/*') ? line.indexOf('*/', 2) : line.indexOf('-->', 4);
      if (close === -1) {
        inBlock = true;
      }
      continue;
    }
    code += 1;
  }
  return { physical, code };
}

function classify(rel) {
  const p = rel.split(path.sep).join('/');
  const base = path.basename(p);
  const ext = path.extname(p).toLowerCase();
  // Generated lockfile and local tool settings are not hand-written source; they are excluded.
  if (base === 'package-lock.json' || p.startsWith('.claude/')) return null;
  if (p.startsWith('tests/')) {
    if (ext === '.js') return 'tests';
    return null;
  }
  if (p.startsWith('client/src/styles/') || p === 'client/index.html') return 'design';
  if (ext === '.sql') return 'sql';
  if (ext === '.js' && (p.startsWith('server/') || p.startsWith('client/src/') || p.startsWith('scripts/'))) return 'app';
  if (ext === '.js' && !p.includes('/') && ['webpack.config.js', 'jest.config.js'].includes(base)) return 'config';
  if (ext === '.json' || base === '.babelrc' || base === '.env.example' || base === '.gitignore'
    || ext === '.bat' || ext === '.ps1' || ext === '.sh' || ext === '.cmd') return 'config';
  return null;
}

function main() {
  const totals = {};
  const files = {};
  for (const abs of walk(ROOT)) {
    const rel = path.relative(ROOT, abs);
    const category = classify(rel);
    if (!category) continue;
    const counts = countFile(abs);
    if (!totals[category]) totals[category] = { physical: 0, code: 0, files: 0 };
    totals[category].physical += counts.physical;
    totals[category].code += counts.code;
    totals[category].files += 1;
    files[rel.split(path.sep).join('/')] = { category, ...counts };
  }

  const order = ['app', 'tests', 'design', 'sql', 'config'];
  const lines = [];
  lines.push('Line count report (scripts/loc.js)');
  lines.push('Code = nonblank lines that are not comment-only (see the comment policy in scripts/loc.js).');
  lines.push('');
  lines.push(['category', 'files', 'physical', 'code'].map((h, i) => (i === 0 ? h.padEnd(10) : h.padStart(10))).join(''));
  for (const name of order) {
    const t = totals[name] || { physical: 0, code: 0, files: 0 };
    lines.push([name.padEnd(10), String(t.files).padStart(10), String(t.physical).padStart(10), String(t.code).padStart(10)].join(''));
  }
  const appTests = (totals.app ? totals.app.code : 0) + (totals.tests ? totals.tests.code : 0);
  lines.push('');
  lines.push(`Application + test code (app + tests), code lines: ${appTests}`);
  lines.push(`Reference target range: ${TARGET_MIN}-${TARGET_MAX} code lines.`);
  if (appTests < TARGET_MIN) lines.push(`Below the range by ${TARGET_MIN - appTests} lines.`);
  else if (appTests > TARGET_MAX) lines.push(`Above the range by ${appTests - TARGET_MAX} lines.`);
  else lines.push('Within the reference target range.');

  const report = lines.join('\n');
  process.stdout.write(`${report}\n`);
  if (process.argv.includes('--json')) {
    const jsonPath = path.join(ROOT, 'docs', 'evidence', 'loc.json');
    fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
    fs.writeFileSync(jsonPath, JSON.stringify({ totals, appTestCode: appTests, files }, null, 2));
    process.stdout.write(`Wrote ${path.relative(ROOT, jsonPath)}\n`);
  }
}

main();
