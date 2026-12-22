// Small things to try on the research pages: approve an AI edit, fix a build,
// and see why two papers are linked. Everything runs in the page; no network.

const first = <T extends Element>(selector: string, root: ParentNode = document): T | null => root.querySelector<T>(selector);
const every = <T extends Element>(selector: string, root: ParentNode = document): T[] => Array.from(root.querySelectorAll<T>(selector));

/** AI assistant: pick a command, then approve or reject the proposed edit. */
function initAssistant(root: HTMLElement): void {
  const commands = every<HTMLButtonElement>("[data-command]", root);
  const before = first<HTMLElement>("[data-before]", root);
  const after = first<HTMLElement>("[data-after]", root);
  const status = first<HTMLElement>("[data-status]", root);
  if (!before || !after || !status) return;

  const show = (command: HTMLButtonElement): void => {
    for (const other of commands) other.setAttribute("aria-pressed", String(other === command));
    before.textContent = command.dataset.from ?? "";
    after.textContent = command.dataset.to ?? "";
    status.textContent = "Waiting for you";
    root.dataset.state = "proposed";
  };
  for (const command of commands) command.addEventListener("click", () => show(command));
  first("[data-approve]", root)?.addEventListener("click", () => {
    root.dataset.state = "approved";
    status.textContent = "Approved. Your file is updated.";
  });
  first("[data-reject]", root)?.addEventListener("click", () => {
    root.dataset.state = "rejected";
    status.textContent = "Rejected. Nothing changed.";
  });
}

/** Compiler: one press corrects the line and the page appears. */
function initCompiler(root: HTMLElement): void {
  const button = first<HTMLButtonElement>("[data-fix]", root);
  const command = first<HTMLElement>("[data-typo]", root);
  const status = first<HTMLElement>("[data-status]", root);
  if (!button || !command || !status) return;
  button.addEventListener("click", () => {
    const fixed = root.dataset.state !== "fixed";
    root.dataset.state = fixed ? "fixed" : "broken";
    command.textContent = fixed ? "\\section" : "\\sectoin";
    status.textContent = fixed ? "Compiled. 0 errors" : "Build stopped. 1 error";
    button.textContent = fixed ? "Break it again" : "Fix it";
  });
}

/** Knowledge graph: choosing a paper lights its links and says why they exist. */
function initGraph(root: HTMLElement): void {
  const papers = every<HTMLButtonElement>("[data-paper]", root);
  const links = every<SVGLineElement>("[data-link]", root);
  const title = first<HTMLElement>("[data-title]", root);
  const reasons = first<HTMLElement>("[data-reasons]", root);
  if (!title || !reasons) return;

  const show = (paper: HTMLButtonElement): void => {
    const key = paper.dataset.paper ?? "";
    const near = new Set([key]);
    reasons.replaceChildren();
    for (const link of links) {
      const ends = (link.dataset.link ?? "").split(" ");
      const active = ends.includes(key);
      link.classList.toggle("is-active", active);
      if (!active) continue;
      const other = ends[0] === key ? ends[1] : ends[0];
      if (!other) continue;
      near.add(other);
      const item = document.createElement("li");
      const name = document.createElement("strong");
      name.textContent = other;
      item.append(name, link.dataset.reason ?? "");
      reasons.append(item);
    }
    for (const other of papers) {
      other.setAttribute("aria-pressed", String(other === paper));
      other.classList.toggle("is-far", !near.has(other.dataset.paper ?? ""));
    }
    title.textContent = paper.dataset.name ?? "";
  };
  for (const paper of papers) paper.addEventListener("click", () => show(paper));
  if (papers[0]) show(papers[0]);
}

every<HTMLElement>("[data-try=assistant]").forEach(initAssistant);
every<HTMLElement>("[data-try=compiler]").forEach(initCompiler);
every<HTMLElement>("[data-try=graph]").forEach(initGraph);

export {};
