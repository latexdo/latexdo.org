/** Snippet bodies are stored in editor snippet syntax; show them as the LaTeX they insert. */
export const snippetText = (body) =>
  String(body)
    // A placeholder ends at its first unescaped "}"; an opening "{" needs no escape.
    .replace(/\$\{\d+:((?:[^}\\]|\\.)*)\}/g, "$1")
    .replace(/\$\{\d+\}|\$\d+/g, "")
    .replace(/\\([\\${}])/g, "$1");
