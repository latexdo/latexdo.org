import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const ignoredDirectories = new Set([
  ".git",
  ".wrangler",
  "node_modules",
]);

function findHtmlFiles(directory) {
  const entries = readdirSync(directory, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (!ignoredDirectories.has(entry.name)) {
        files.push(...findHtmlFiles(join(directory, entry.name)));
      }
      continue;
    }

    if (entry.isFile() && entry.name.endsWith(".html")) {
      files.push(join(directory, entry.name));
    }
  }

  return files;
}

const root = process.cwd();
const headerPattern = /<header class="site-header" data-header>[\s\S]*?<\/header>/g;
const headerIncludePattern = /<div data-header-src="\/partials\/header\.html"><\/div>/g;
const footerPattern = /<footer class="site-footer">[\s\S]*?<\/footer>/g;
const footerIncludePattern = /<div data-footer-src="\/partials\/footer\.html"><\/div>/g;
// Shows cached partials before the first paint, so page changes don't flash.
const partialsScriptPattern = /<head>[\s\S]*<script src="\/assets\/partials\.js"><\/script>[\s\S]*<\/head>/;
const headerPartial = join(root, "partials", "header.html");
const footerPartial = join(root, "partials", "footer.html");
const partials = new Set([headerPartial, footerPartial]);
const htmlFiles = findHtmlFiles(root)
  .filter((file) => !partials.has(file))
  // The admin console is an app behind a login, without the site's shell.
  .filter((file) => file !== join(root, "admin", "index.html"))
  .sort();
const errors = [];
const headerPartialHtml = readFileSync(headerPartial, "utf8");
const footerPartialHtml = readFileSync(footerPartial, "utf8");
const headerPartialMatches = [...headerPartialHtml.matchAll(headerPattern)];
const footerPartialMatches = [...footerPartialHtml.matchAll(footerPattern)];

if (headerPartialMatches.length !== 1) {
  errors.push(
    `partials/header.html: expected 1 site header, found ${headerPartialMatches.length}`,
  );
}

if (footerPartialMatches.length !== 1) {
  errors.push(
    `partials/footer.html: expected 1 site footer, found ${footerPartialMatches.length}`,
  );
}

for (const file of htmlFiles) {
  const relativePath = relative(root, file);
  const html = readFileSync(file, "utf8");
  const headers = [...html.matchAll(headerPattern)];
  const headerIncludes = [...html.matchAll(headerIncludePattern)];
  const footers = [...html.matchAll(footerPattern)];
  const footerIncludes = [...html.matchAll(footerIncludePattern)];

  if (headers.length !== 0) {
    errors.push(`${relativePath}: expected 0 copied site headers, found ${headers.length}`);
  }

  if (headerIncludes.length !== 1) {
    errors.push(
      `${relativePath}: expected 1 header include pointing to /partials/header.html, found ${headerIncludes.length}`,
    );
  }

  if (footers.length !== 0) {
    errors.push(`${relativePath}: expected 0 copied site footers, found ${footers.length}`);
  }

  if (footerIncludes.length !== 1) {
    errors.push(
      `${relativePath}: expected 1 footer include pointing to /partials/footer.html, found ${footerIncludes.length}`,
    );
  }

  // Release pages are written by the desktop release workflow, not here.
  if (!relativePath.startsWith("downloads/") && !partialsScriptPattern.test(html)) {
    errors.push(`${relativePath}: expected <script src="/assets/partials.js"></script> in <head>`);
  }
}

if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
}

console.log(
  `Checked ${htmlFiles.length} HTML pages: each points to header and footer partials.`,
);
