// Renders what each store extension produces, so the store can show results and
// not only code: template pages as WebP, snippets as cropped SVG.
//
// Run it by hand after changing store/extensions/catalog.json:
//   npm run render:store
// It needs pdflatex, latexmk, pdfcrop, pdftocairo and cwebp. The images and
// assets/store/previews.json are committed, so the normal build needs no TeX.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { snippetText } from "./store-snippets.mjs";

const run = promisify(execFile);
const root = fileURLToPath(new URL("../", import.meta.url));
const output = join(root, "assets/store");
const catalog = JSON.parse(readFileSync(join(root, "store/extensions/catalog.json"), "utf8"));
const scratch = mkdtempSync(join(tmpdir(), "latexdo-store-"));

// The pages worth showing; the others show their first page.
const templatePages = { "thesis-dissertation": [1, 6, 12] };

// Setup snippets go in the preamble and draw nothing themselves.
const setupSnippets = new Set(["theoremsetup", "listingsetup", "changessetup"]);

// Inline snippets are shown the way they are used: inside a sentence.
const contexts = {
  algorithmfunction: (body) => `\\begin{algorithmic}[1]\n${body}\n\\end{algorithmic}`,
  quantity: (body) => `The object accelerates at ${body}.`,
  number: (body) => `We use a learning rate of ${body}.`,
  quantityrange: (body) => `Samples were stored at ${body}.`,
  chemformula: (body) => `The solution contains ${body}.`,
  inlinecode: (body) => `The call ${body} returns the result.`,
  added: (body) => `This sentence has ${body} in it.`,
  deleted: (body) => `This sentence has ${body} in it.`,
  replaced: (body) => `This sentence has ${body} in it.`,
  todo: (body) => `Our method is faster than all baselines.${body}`,
};

const document = (body) => `\\documentclass[11pt]{article}
\\usepackage[T1]{fontenc}
\\usepackage{lmodern}
\\usepackage[textwidth=11.5cm,marginparwidth=3.2cm]{geometry}
\\usepackage{amsmath,amssymb,amsthm,mathtools,graphicx,xcolor,booktabs,multirow,longtable,threeparttable,subcaption,siunitx,chemfig,listings,algorithm,algpseudocode,pgfplots,url}
\\usepackage[version=4]{mhchem}
\\usepackage[draft]{changes} % also loads todonotes
\\usepgfplotslibrary{groupplots}
\\pgfplotsset{compat=1.18}
\\newtheorem{theorem}{Theorem}
\\newtheorem{lemma}{Lemma}
\\theoremstyle{definition}
\\newtheorem{definition}{Definition}
\\DeclareMathOperator*{\\argmin}{arg\\,min}
\\lstdefinestyle{paper}{basicstyle=\\ttfamily\\small, numbers=left, numberstyle=\\tiny\\color{gray}, keywordstyle=\\color{blue!70!black}\\bfseries, commentstyle=\\color{green!40!black}\\itshape, stringstyle=\\color{red!60!black}, breaklines=true, frame=tb, captionpos=b, showstringspaces=false}
\\lstset{style=paper}
\\pagestyle{empty}
\\setlength{\\parindent}{0pt}
\\begin{document}
${body}
\\end{document}
`;

const latex = (directory) =>
  run("latexmk", ["-pdf", "-interaction=nonstopmode", "-no-shell-escape", "main.tex"], { cwd: directory, maxBuffer: 1 << 26 })
    .catch(() => { throw new Error(`LaTeX failed; see ${join(directory, "main.log")}`); });

async function renderTemplate(extension, template) {
  const directory = join(scratch, template.id);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "main.tex"), template.mainTex);
  if (template.bibTex) writeFileSync(join(directory, "references.bib"), template.bibTex);
  await latex(directory);
  const pages = [];
  for (const number of templatePages[template.id] ?? [1]) {
    const png = join(directory, `page-${number}`);
    await run("pdftocairo", ["-png", "-singlefile", "-f", `${number}`, "-l", `${number}`, "-scale-to-x", "1000", "-scale-to-y", "-1", "main.pdf", png], { cwd: directory });
    const name = `${extension.id}/page-${number}.webp`;
    mkdirSync(join(output, extension.id), { recursive: true });
    await run("cwebp", ["-quiet", "-q", "82", `${png}.png`, "-o", join(output, name)]);
    const header = readFileSync(`${png}.png`);
    pages.push({ src: `/assets/store/${name}`, width: header.readUInt32BE(16), height: header.readUInt32BE(20), page: number });
  }
  return ["pages", extension.id, pages];
}

async function renderSnippet(extension, snippet) {
  const directory = join(scratch, `${extension.id}-${snippet.label}`);
  mkdirSync(join(directory, "code"), { recursive: true });
  writeFileSync(join(directory, "code/example.py"), "def mean(xs):\n    return sum(xs) / len(xs)\n");
  const body = snippetText(snippet.insertText);
  // Cross-references point into the author's own paper; show a letter, not "??".
  const shown = (contexts[snippet.label]?.(body) ?? body).replace(/~?\\ref\{[^}]*\}/g, "~A");
  writeFileSync(join(directory, "main.tex"), document(shown));
  await latex(directory);
  await run("pdfcrop", ["--margins", "6", "main.pdf", "crop.pdf"], { cwd: directory });
  mkdirSync(join(output, extension.id), { recursive: true });
  const name = `${extension.id}/${snippet.label}.svg`;
  await run("pdftocairo", ["-svg", "-f", "1", "-l", "1", "crop.pdf", join(output, name)], { cwd: directory });
  const svg = readFileSync(join(output, name), "utf8");
  const [, width, height] = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
  return ["snippets", `${extension.id}/${snippet.label}`, { src: `/assets/store/${name}`, width: Math.round(width), height: Math.round(height) }];
}

// Start clean, so images of removed extensions do not linger.
for (const extension of catalog.extensions) {
  rmSync(join(output, extension.id), { recursive: true, force: true });
}

const jobs = catalog.extensions.flatMap((extension) => [
  ...(extension.contributes?.templates ?? []).map((template) => () => renderTemplate(extension, template)),
  ...(extension.contributes?.snippets ?? [])
    .filter((snippet) => !setupSnippets.has(snippet.label))
    .map((snippet) => () => renderSnippet(extension, snippet)),
]);
const previews = { pages: {}, snippets: {} };
const results = new Array(jobs.length);
let next = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  while (next < jobs.length) {
    const index = next++;
    results[index] = await jobs[index]();
  }
}));
for (const [kind, key, value] of results) previews[kind][key] = value;
writeFileSync(join(output, "previews.json"), `${JSON.stringify(previews, null, 2)}\n`);
rmSync(scratch, { recursive: true, force: true });
console.log(`Rendered ${Object.keys(previews.pages).length} templates and ${Object.keys(previews.snippets).length} snippets.`);
