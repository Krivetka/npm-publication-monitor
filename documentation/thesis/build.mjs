// Builds the explanatory note of the bachelor project as one HTML file for Microsoft Word,
// after "Рекомендации по оформлению пояснительной записки (2026/27)": title page, declaration,
// abstract, summary in Russian, contents, abbreviations, INTRODUCTION, parts 1–4, CONCLUSION,
// REFERENCES, APPENDICES. convert.ps1 then opens the file in Word, inserts the table of
// contents and the page numbers and saves Kuliashov_Ivan_Thesis.docx and .pdf.
//
//   node documentation/thesis/build.mjs [--root <folder with the Markdown files>] [--out <file.html>]
//
// The format of the Markdown files:
//   # Title                         one per file; the build numbers the parts 1–4
//   ## Subsection                   numbered 1.1., 1.2. …
//   [^key]                          a Chicago footnote from sources.json (note, then short form, Ibid.)
//   ![Caption](path){#fig:label}    "Image 1.2. Caption" under the picture; @fig:label in the text
//   Table: Title {#tab:label}       "Table 1.2" at the right, the title above the table; @tab:label
//   # Title {#app:label}            an appendix; @app:label in the text; appendices are ordered by
//                                   their first reference

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';

const here = dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const root = resolve(arg('--root', here));
const outFile = resolve(arg('--out', join(here, '..', 'build', 'thesis-word.html')));
const cache = join(here, '..', 'build', 'thesis-images');
mkdirSync(dirname(outFile), { recursive: true });
mkdirSync(cache, { recursive: true });
const meta = JSON.parse(readFileSync(join(root, 'meta.json'), 'utf8'));
const sources = existsSync(join(root, 'sources.json')) ? JSON.parse(readFileSync(join(root, 'sources.json'), 'utf8')) : {};

const warnings = [];
const warn = (m) => warnings.push(m);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = (s) => marked.parseInline(s);
const read = (name) => (existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8').replace(/\r\n/g, '\n') : null);

// ── the parts and their sizes (characters with spaces; requirement 3.1, 1 page ≈ 1 800) ──
const PARTS = [
  { file: '00-introduction.md', numbered: false, range: [1800, 3600] },
  { file: '01-analytical.md', numbered: true, range: [9000, 10800] },
  { file: '02-requirements.md', numbered: true, range: [10800, 12600] },
  { file: '03-technical.md', numbered: true, range: [16200, 18000] },
  { file: '04-retrospective.md', numbered: true, range: [2700, 3600] },
  { file: '05-conclusion.md', numbered: false, range: [1800, 2700] },
];
const TOTAL = [36000, 54000];

// ── images: Word needs a bitmap and both sizes ───────────────────────────────────────────
const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => existsSync(p));
function pngSize(file) {
  const b = readFileSync(file);
  if (b.readUInt32BE(12) !== 0x49484452) throw new Error(`not a PNG: ${file}`);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}
// an SVG diagram is drawn to a PNG once, at twice its size
function bitmap(file) {
  if (!file.toLowerCase().endsWith('.svg')) return file;
  const png = join(cache, `${basename(file, '.svg')}.png`);
  const svg = readFileSync(file, 'utf8');
  const box = /viewBox="([\d.\s-]+)"/.exec(svg)?.[1].trim().split(/\s+/).map(Number);
  const w = Math.round(box ? box[2] : Number(/width="(\d+)/.exec(svg)?.[1] ?? 1000));
  const h = Math.round(box ? box[3] : Number(/height="(\d+)/.exec(svg)?.[1] ?? 700));
  if (!EDGE) throw new Error('an SVG diagram needs Edge or Chrome to be drawn');
  const page = join(cache, `${basename(file, '.svg')}.html`);
  writeFileSync(page, `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#fff}img{display:block;width:${w}px;height:${h}px}</style><img src="file:///${file.replace(/\\/g, '/')}">`);
  execFileSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=2', `--window-size=${w},${h}`, `--screenshot=${png}`, `file:///${page.replace(/\\/g, '/')}`], { stdio: 'ignore' });
  return png;
}
const TEXT_WIDTH = 640; // px at 96 dpi: 175 mm between the margins
function imgTag(file, alt, maxHeight = 780) {
  const png = bitmap(file);
  const { w, h } = pngSize(png);
  let width = Math.min(TEXT_WIDTH, w);
  if ((width * h) / w > maxHeight) width = Math.round((maxHeight * w) / h);
  return `<img src="file:///${png.replace(/\\/g, '/')}" width="${width}" height="${Math.round((width * h) / w)}" alt="${esc(alt)}">`;
}

// ── first pass: labels and numbers ───────────────────────────────────────────────────────
const labels = new Map(); // label → printed reference
// a figure with or without a label; both are numbered in the order of the text
const FIG = /^!\[([^\]]*)\]\(([^)]+)\)(?:\{#(fig:[\w-]+)\})?\s*$/gm;
const TAB = /^Table: (.+?)(?:\s*\{#(tab:[\w-]+)\})?\s*$/gm;
function number(md, prefix) {
  let fig = 0;
  let tab = 0;
  for (const m of md.matchAll(FIG)) {
    fig++;
    if (m[3]) labels.set(m[3], `Image ${prefix}${fig}`);
  }
  for (const m of md.matchAll(TAB)) {
    tab++;
    if (m[2]) labels.set(m[2], `Table ${prefix}${tab}`);
  }
}

const body = PARTS.map((p) => ({ ...p, md: read(p.file) })).filter((p) => {
  if (p.md === null) warn(`missing part: ${p.file}`);
  return p.md !== null;
});
let chapterNo = 0;
for (const p of body) {
  p.no = p.numbered ? ++chapterNo : null;
  number(p.md, p.no ? `${p.no}.` : '');
}

// appendices: every file of appendices/, in the order of the first reference in the text
const appDir = join(root, 'appendices');
const appFiles = existsSync(appDir) ? readdirSync(appDir).filter((f) => f.endsWith('.md')) : [];
const appendices = appFiles.map((f) => {
  const md = readFileSync(join(appDir, f), 'utf8').replace(/\r\n/g, '\n');
  const head = /^# (.+?)(?:\s*\{#(app:[\w-]+)\})?\s*$/m.exec(md);
  if (!head) throw new Error(`appendix ${f} has no "# Title {#app:label}" line`);
  return { file: `appendices/${f}`, title: head[1].trim(), label: head[2] ?? `app:${basename(f, '.md')}`, md: md.replace(head[0], '').trim() };
});
const allText = body.map((p) => p.md).join('\n');
const firstRef = (label) => {
  const i = allText.indexOf(`@${label}`);
  return i < 0 ? Number.MAX_SAFE_INTEGER : i;
};
appendices.sort((a, b) => firstRef(a.label) - firstRef(b.label) || a.file.localeCompare(b.file));
appendices.forEach((a, i) => {
  a.no = i + 1;
  labels.set(a.label, `Appendix ${a.no}`);
  if (firstRef(a.label) === Number.MAX_SAFE_INTEGER) warn(`appendix "${a.title}" (${a.label}) is not referred to in the text`);
  number(a.md, `A.${a.no}.`);
});

// ── footnotes: Chicago notes with continuous numbers ─────────────────────────────────────
const cited = new Set();
const seen = new Set();
let noteNo = 0;
let previous = null; // key of the previous note when it cited one source
const notes = [];
const entry = (key) => {
  let e = sources[key];
  let k = key;
  if (e?.alias) {
    k = e.alias;
    e = sources[k];
  }
  if (!e) {
    warn(`unknown source: ${key}`);
    return { key: k, e: { note: `[unknown source ${key}].`, short: `[unknown source ${key}].`, bib: '', sort: 'zzz' } };
  }
  return { key: k, e };
};
function footnote(keys) {
  const items = keys.map(entry);
  const texts = items.map(({ key, e }) => {
    cited.add(key);
    const text = items.length === 1 && previous === key ? 'Ibid.' : seen.has(key) ? e.short : e.note;
    seen.add(key);
    return text;
  });
  previous = items.length === 1 ? items[0].key : null;
  const n = ++noteNo;
  // several sources in one note are separated by semicolons
  const text = texts.map((t, i) => (i < texts.length - 1 ? t.replace(/\.(["*]?)$/, '$1') : t)).join('; ');
  notes.push(`<div style='mso-element:footnote' id=ftn${n}><p class=MsoFootnoteText><a style='mso-footnote-id:ftn${n}' href="#_ftnref${n}" name="_ftn${n}" title=""><span class=MsoFootnoteReference><span style='mso-special-character:footnote'><![if !supportFootnotes]>[${n}]<![endif]></span></span></a> ${inline(text)}</p></div>`);
  return `<a style='mso-footnote-id:ftn${n}' href="#_ftn${n}" name="_ftnref${n}" title=""><span class=MsoFootnoteReference><span style='mso-special-character:footnote'><![if !supportFootnotes]>[${n}]<![endif]></span></span></a>`;
}

// ── one Markdown text to HTML ────────────────────────────────────────────────────────────
function render(md, dir, { prefix, sectionPrefix, appendix = false }) {
  let fig = 0;
  let tab = 0;
  let sec = 0;
  let sub = 0;
  let text = md;
  // references to figures, tables and appendices
  text = text.replace(/@((?:fig|tab|app):[\w-]+)/g, (m, label) => {
    if (!labels.has(label)) warn(`unknown label: ${m}`);
    return labels.get(label) ?? m;
  });
  // figures
  const figure = (alt, src) => {
    fig++;
    const file = resolve(dir, src);
    if (!existsSync(file)) {
      warn(`missing image: ${src}`);
      return `\n\n<p class="cap">[missing image: ${esc(src)}]</p>\n\n`;
    }
    return `\n\n<p class="fig">${imgTag(file, alt)}</p>\n<p class="cap">Image ${prefix}${fig}. ${inline(alt)}</p>\n\n`;
  };
  text = text.replace(FIG, (m, alt, src) => figure(alt, src));
  // tables: the number at the right, the title above the table
  text = text.replace(TAB, (m, title) => `\n\n<p class="tnum">Table ${prefix}${++tab}</p>\n<p class="ttitle">${inline(title)}</p>\n\n`);
  // footnotes: neighbouring markers make one note
  text = text.replace(/(?:\[\^[\w-]+\])+/g, (m) => `⟦fn:${[...m.matchAll(/\[\^([\w-]+)\]/g)].map((x) => x[1]).join(',')}⟧`);

  let html = marked.parse(text);
  html = html.replace(/<h([2-6])>([\s\S]*?)<\/h\1>/g, (m, lv, t) => {
    const level = Number(lv);
    if (appendix) return level === 2 ? `<h3 style="font-style:normal">${t}</h3>` : `<h4>${t}</h4>`;
    if (level === 2) {
      sec++;
      sub = 0;
      return `<h2>${sectionPrefix ? `${sectionPrefix}${sec}. ` : ''}${t}</h2>`;
    }
    if (level === 3) {
      sub++;
      return `<h3>${sectionPrefix ? `${sectionPrefix}${sec}.${sub}. ` : ''}${t}</h3>`;
    }
    return `<h4>${t}</h4>`;
  });
  // the first paragraph after a heading, a table or a figure has the same indent as the others
  return html.replace(/⟦fn:([\w,-]+)⟧/g, (m, keys) => footnote(keys.split(',')));
}

// ── the body ─────────────────────────────────────────────────────────────────────────────
const sizes = [];
let main = '';
for (const p of body) {
  const head = /^# (.+)$/m.exec(p.md);
  if (!head) throw new Error(`${p.file} has no "# Title" line`);
  const title = `${p.no ? `${p.no}. ` : ''}${head[1].trim().toUpperCase()}`;
  const text = p.md.replace(head[0], '').trim();
  sizes.push([p.file, p.md.length, p.range]);
  main += `<h1>${esc(title)}</h1>\n${render(text, root, { prefix: p.no ? `${p.no}.` : '', sectionPrefix: p.no ? `${p.no}.` : '' })}\n`;
}

// references: only the sources that are cited, alphabetically, Cyrillic before Latin
const cyr = (s) => /^[\u0400-\u04FF]/.test(s);
const bibliography = [...cited]
  .map((k) => sources[k])
  .filter(Boolean)
  .sort((a, b) => Number(cyr(b.sort)) - Number(cyr(a.sort)) || a.sort.localeCompare(b.sort, 'en'));
const references = `<h1>REFERENCES</h1>\n${bibliography.map((e) => `<p class="bib">${inline(e.bib)}</p>`).join('\n')}\n`;

let appendixHtml = appendices.length ? '<h1>APPENDICES</h1>\n' : '';
appendices.forEach((a, i) => {
  appendixHtml += `${i === 0 ? '' : '<br clear="all" style="page-break-before:always">'}<p class="appnum">APPENDIX ${a.no}</p>\n<p class="apptitle">${inline(a.title)}</p>\n${render(a.md, dirname(join(root, a.file)), { prefix: `A.${a.no}.`, sectionPrefix: '', appendix: true })}\n`;
});

// ── the pages before the contents ────────────────────────────────────────────────────────
const blank = (n) => '<p class="t">&nbsp;</p>'.repeat(n);
const titlePage = `<div class="title">
<p class="t">${esc(meta.university)}</p>
<p class="t">${esc(meta.department)}</p>
<p class="t">${esc(meta.program)}</p>
${blank(9)}
<p class="t tb">${esc(meta.author)}</p>
<p class="t">${esc(meta.year_of_study)}</p>
${blank(4)}
<p class="t tb">${esc(meta.title)}</p>
${blank(1)}
<p class="t">${esc(meta.kind)}</p>
${blank(7)}
<p class="t tr">${esc(meta.supervisor)}</p>
${blank(9)}
<p class="t">${esc(meta.city)}, ${esc(meta.year)}</p>
</div>`;
const pageBreak = '<br clear="all" style="page-break-before:always">';
const declaration = `<p class="front-title">Declaration of authenticity of the bachelor project</p>
${blank(1)}
<p class="t">${esc(meta.authorName)}</p>
<p class="t small">(name of the author)</p>
${blank(1)}
<p class="t">${esc(meta.titleSentence)}</p>
<p class="t small">(title of the final project in English)</p>
${blank(1)}
<p>I confirm that this bachelor project is the result of my own original work. The project does not contain any violations listed in the “Regulation on the Independence of Written and Creative Work at the European Humanities University”. I certify that I have read this Regulation, including the consequences that may result from the discovery of violations of academic ethics by me. Also, neither the entire project nor any part of it has been submitted to any other higher education institution as a thesis, academic paper, or final project.</p>
${blank(3)}
<p class="t tr">______________________</p>
<p class="t tr small">(author’s signature)</p>`;
function summaryPage(file, author, title, keywordsLabel, keywords, limit) {
  const md = read(file);
  if (md === null) {
    warn(`missing: ${file}`);
    return '';
  }
  const text = md.replace(/^# .*$/m, '').trim();
  if (text.length > limit) warn(`${file}: ${text.length} characters, the limit is ${limit}`);
  return `${pageBreak}<p class="front-author">${esc(author)}</p>
<p class="front-title">${esc(title)}</p>
<p class="front-keys">${esc(keywordsLabel)}: <i>${esc(keywords)}</i></p>
${marked.parse(text)}`;
}
const abstractPage = summaryPage('abstract.md', meta.authorName, meta.titleSentence, 'Keywords', meta.keywords, 2000);
const resumePage = summaryPage('resume-ru.md', meta.authorNameRu ?? meta.authorName, meta.titleRu ?? meta.titleSentence, 'Ключевые слова', meta.keywordsRu ?? meta.keywords, 2000);
const abbreviations = read('abbreviations.md');
const abbreviationsHtml = abbreviations ? `<h1>ABBREVIATIONS</h1>\n${marked.parse(abbreviations.replace(/^# .*$/m, '').trim())}\n` : '';

const css = `
@page WordSection1 { size: 595.3pt 841.9pt; margin: 56.7pt 28.35pt 56.7pt 70.9pt; mso-header-margin: 28.35pt; mso-footer-margin: 28.35pt; mso-paper-source: 0; }
div.WordSection1 { page: WordSection1; }
body { font-family: "Times New Roman", serif; font-size: 12pt; line-height: 150%; }
p { margin: 0; text-align: justify; text-indent: 1.25cm; line-height: 150%; }
h1 { font-size: 12pt; font-weight: bold; text-align: center; text-transform: uppercase; margin: 0 0 12pt; page-break-before: always; line-height: 150%; }
h2 { font-size: 12pt; font-weight: bold; text-align: left; margin: 12pt 0 6pt; text-indent: 1.25cm; line-height: 150%; page-break-after: avoid; }
h3 { font-size: 12pt; font-weight: bold; font-style: italic; text-align: left; margin: 10pt 0 4pt; text-indent: 1.25cm; line-height: 150%; page-break-after: avoid; }
h4 { font-size: 12pt; font-weight: bold; margin: 8pt 0 4pt; text-indent: 1.25cm; }
ul, ol { margin: 0 0 0 1.25cm; }
li { text-align: justify; line-height: 150%; }
li p { text-indent: 0; }
table { border-collapse: collapse; width: 100%; margin: 0 0 10pt; }
th, td { border: 1px solid #000; padding: 2pt 4pt; vertical-align: top; text-align: left; font-size: 10.5pt; line-height: 115%; }
th p, td p { text-indent: 0; text-align: left; line-height: 115%; }
th { font-weight: bold; }
p.fig { text-align: center; text-indent: 0; margin: 8pt 0 2pt; page-break-after: avoid; }
p.cap { text-align: center; text-indent: 0; font-size: 11pt; margin: 0 0 10pt; line-height: 115%; }
p.tnum { text-align: right; text-indent: 0; font-size: 11pt; margin: 8pt 0 0; line-height: 115%; page-break-after: avoid; }
p.ttitle { text-align: center; text-indent: 0; font-size: 11pt; font-weight: bold; margin: 0 0 4pt; line-height: 115%; page-break-after: avoid; }
p.bib { text-indent: -1.25cm; margin: 0 0 6pt 1.25cm; text-align: left; }
p.appnum { text-align: right; text-indent: 0; font-weight: bold; }
p.apptitle { text-align: center; text-indent: 0; font-weight: bold; margin: 0 0 10pt; page-break-after: avoid; }
code { font-family: "Courier New", monospace; font-size: 10.5pt; }
pre { font-family: "Courier New", monospace; font-size: 9.5pt; line-height: 115%; margin: 4pt 0 8pt; }
p.t { text-align: center; text-indent: 0; line-height: 130%; }
p.tb { font-weight: bold; }
p.tr { text-align: right; }
p.small { font-size: 10pt; }
p.front-author, p.front-title { text-align: center; text-indent: 0; font-weight: bold; }
p.front-keys { text-indent: 0; margin: 6pt 0 8pt; text-align: left; }
p.tochead { font-weight: bold; text-align: center; text-indent: 0; margin: 0 0 12pt; }
p.toc-placeholder { text-indent: 0; text-align: left; }
p.MsoFootnoteText, div.MsoFootnoteText { font-size: 10pt; line-height: 100%; text-indent: 0; margin: 0; text-align: left; }
span.MsoFootnoteReference { vertical-align: super; }
`;

const html = `<html xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40" lang="en">
<head><meta http-equiv="Content-Type" content="text/html; charset=utf-8"><title>${esc(meta.titleSentence)}</title>
<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]-->
<style>${css}</style></head>
<body><div class="WordSection1">
${titlePage}
${pageBreak}
${declaration}
${abstractPage}
${resumePage}
${pageBreak}
<p class="tochead">CONTENTS</p>
<p class="toc-placeholder">[[TOC]]</p>
${abbreviationsHtml}
${main}
${references}
${appendixHtml}
</div>
<div style='mso-element:footnote-list'>
${notes.join('\n')}
</div>
</body></html>`;
// Word takes the width of a table from the attribute, not from the style sheet
writeFileSync(outFile, html.replace(/(?<=\d) (?=\d{3}(?!\d))/g, '&nbsp;').replace(/(?<=\d) (?=%)/g, '&nbsp;').replace(/<table>/g, '<table border="1" cellspacing="0" cellpadding="0" width="100%" style="width:100.0%;border-collapse:collapse;mso-table-layout-alt:autofit">'));

// ── report ───────────────────────────────────────────────────────────────────────────────
let total = 0;
for (const [file, n, [lo, hi]] of sizes) {
  total += n;
  console.log(`  ${file.padEnd(24)} ${String(n).padStart(6)} chars  (${lo}–${hi})  ${n < lo ? 'below' : n > hi ? 'ABOVE' : 'ok'}`);
}
console.log(`  ${'main text'.padEnd(24)} ${String(total).padStart(6)} chars  (${TOTAL[0]}–${TOTAL[1]})  ${total < TOTAL[0] ? 'below' : total > TOTAL[1] ? 'ABOVE' : 'ok'}`);
console.log(`  footnotes ${noteNo}, sources cited ${cited.size}, appendices ${appendices.length}: ${appendices.map((a) => `${a.no} ${a.title}`).join('; ')}`);
for (const w of [...new Set(warnings)]) console.log(`  WARNING ${w}`);
console.log(`written ${outFile}`);
process.exit(warnings.some((w) => /unknown|missing image/.test(w)) && process.argv.includes('--strict') ? 1 : 0);
