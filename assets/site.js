import { initConsent } from "./consent.js";
import { initProductDemo } from "./product-demo/index.js";
import { Spring, VelocityTracker, project, reducedMotion, rubberband } from "./motion.js";
function query(selector) {
    return document.querySelector(selector);
}
function queryAll(selector) {
    return Array.from(document.querySelectorAll(selector));
}
function formatBytes(bytes) {
    if (!bytes || !Number.isFinite(bytes))
        return "Installer";
    if (bytes < 1024 * 1024)
        return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
function formatDate(value) {
    if (!value)
        return "latest build";
    const date = new Date(value);
    if (Number.isNaN(date.getTime()))
        return "latest build";
    return date.toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
    });
}
function escapeHtml(value) {
    return value
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;");
}
function formatEur(value) {
    return new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: "EUR",
        maximumFractionDigits: 0,
    }).format(value);
}
const platformIcons = {
    macos: `<svg class="platform-logo" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M16.64 12.08c-.03-2.32 1.9-3.45 1.99-3.5-1.09-1.6-2.79-1.82-3.37-1.84-1.42-.15-2.8.85-3.52.85-.74 0-1.86-.83-3.06-.8-1.56.02-3.02.93-3.82 2.35-1.65 2.86-.42 7.06 1.16 9.37.79 1.13 1.71 2.39 2.92 2.35 1.18-.05 1.62-.75 3.04-.75 1.41 0 1.82.75 3.06.72 1.27-.02 2.06-1.14 2.82-2.28.91-1.3 1.27-2.58 1.29-2.65-.03-.01-2.49-.96-2.52-3.82ZM14.34 5.24c.64-.79 1.07-1.86.95-2.94-.92.04-2.07.63-2.74 1.39-.59.67-1.12 1.78-.98 2.81 1.04.08 2.1-.52 2.77-1.26Z" />
    </svg>`,
    windows: `<svg class="platform-logo" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 5.15 10.8 4v7.38H3V5.15Z" />
      <path d="M12.15 3.82 21 2.5v8.88h-8.85V3.82Z" />
      <path d="M3 12.62h7.8V20L3 18.85v-6.23Z" />
      <path d="M12.15 12.62H21v8.88l-8.85-1.32v-7.56Z" />
    </svg>`,
    linux: `<img class="platform-logo linux-logo" src="../assets/linux-tux.png" alt="" width="36" height="43" />`,
};
const platformMeta = {
    macos: {
        className: "macos",
        eyebrow: "macOS",
        title: "Apple Mac",
        icon: platformIcons.macos,
    },
    windows: {
        className: "windows",
        eyebrow: "Windows",
        title: "Windows PC",
        icon: platformIcons.windows,
    },
    linux: {
        className: "linux",
        eyebrow: "Linux",
        title: "Linux desktop",
        icon: platformIcons.linux,
    },
};
const platformOrder = ["macos", "windows", "linux"];
let clientDeviceHintPromise = null;
const siteIconPaths = {
    Product: `<path d="M4 7h16" /><path d="M7 7v12h10V7" /><path d="M9 7V5h6v2" />`,
    Program: `<path d="M4 5h16" /><path d="M4 12h16" /><path d="M4 19h16" /><path d="M8 5v14" /><path d="M16 5v14" />`,
    Mission: `<circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1.2" />`,
    Programs: `<path d="M4 5h16" /><path d="M4 12h16" /><path d="M4 19h16" /><path d="M8 5v14" /><path d="M16 5v14" />`,
    Individuals: `<circle cx="12" cy="7" r="3" /><path d="M6 21a6 6 0 0 1 12 0" />`,
    Resources: `<circle cx="12" cy="12" r="8" /><path d="m15 9-2 5-5 2 2-5 5-2Z" />`,
    Research: `<path d="M9 3h6" /><path d="M10 3v5l-5 9a3 3 0 0 0 2.6 4.5h8.8A3 3 0 0 0 19 17l-5-9V3" /><path d="M8.5 14h7" />`,
    Blog: `<path d="M5 4h14v16H5z" /><path d="M8 8h8" /><path d="M8 12h8" /><path d="M8 16h5" />`,
    Blogpost: `<path d="M5 4h14v16H5z" /><path d="M8 8h8" /><path d="M8 12h8" /><path d="M8 16h5" />`,
    Organization: `<path d="M4 20h16" /><path d="M6 20V5h9v15" /><path d="M15 10h3v10" /><path d="M9 9h3" /><path d="M9 13h3" /><path d="M9 17h3" />`,
    Community: `<path d="M16 11a3 3 0 1 0-6 0" /><path d="M7 20a5 5 0 0 1 10 0" /><path d="M6 12a2 2 0 1 0 0-4" /><path d="M18 8a2 2 0 1 0 0 4" /><path d="M3 20a4 4 0 0 1 4-4" /><path d="M17 16a4 4 0 0 1 4 4" />`,
    Download: `<path d="M12 4v10" /><path d="m8 10 4 4 4-4" /><path d="M5 20h14" />`,
    Editor: `<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z" /><path d="m13 7 4 4" />`,
    Desktop: `<rect x="4" y="5" width="16" height="11" rx="2" /><path d="M8 20h8" /><path d="M12 16v4" />`,
    Association: `<circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 8h.01" />`,
    About: `<circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 8h.01" />`,
    "Legal Notice": `<circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 8h.01" />`,
    "About the association": `<circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 8h.01" />`,
    "Cookie settings": `<path d="M4 7h10" /><path d="M18 7h2" /><circle cx="16" cy="7" r="2" /><path d="M4 17h2" /><path d="M10 17h10" /><circle cx="8" cy="17" r="2" />`,
    "Association / Legal Notice": `<circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 8h.01" />`,
    "Code of Conduct": `<path d="M12 3 5 6v5c0 4.5 2.9 8.4 7 10 4.1-1.6 7-5.5 7-10V6l-7-3Z" /><path d="m9 12 2 2 4-5" />`,
    Vision: `<circle cx="12" cy="12" r="3" /><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" />`,
    Board: `<circle cx="9" cy="8" r="3" /><circle cx="17" cy="10" r="2.5" /><path d="M3.5 20a5.5 5.5 0 0 1 11 0" /><path d="M14 20a4.5 4.5 0 0 1 7 0" />`,
    Careers: `<rect x="3" y="7" width="18" height="13" rx="2" /><path d="M8 7V4h8v3" /><path d="M3 12a22 22 0 0 0 18 0" /><path d="M12 11v4" />`,
    Volunteering: `<rect x="3" y="7" width="18" height="13" rx="2" /><path d="M8 7V4h8v3" /><path d="M3 12a22 22 0 0 0 18 0" /><path d="M12 11v4" />`,
    Docs: `<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5v-16Z" /><path d="M8 7h8" /><path d="M8 11h8" />`,
    Downloads: `<path d="M12 4v10" /><path d="m8 10 4 4 4-4" /><path d="M5 20h14" />`,
    Roadmap: `<path d="M4 6h7" /><path d="M4 12h10" /><path d="M4 18h16" /><circle cx="16" cy="6" r="2" /><circle cx="19" cy="12" r="2" /><circle cx="21" cy="18" r="2" />`,
    Benchmarks: `<path d="M4 19V5" /><path d="M4 19h16" /><rect x="7" y="11" width="3" height="5" rx="1" /><rect x="12" y="8" width="3" height="8" rx="1" /><rect x="17" y="6" width="3" height="10" rx="1" />`,
    Compiler: `<path d="m10 8-4 4 4 4" /><path d="m14 8 4 4-4 4" /><path d="M12 5l-2 14" />`,
    "Knowledge Graph": `<circle cx="6" cy="7" r="2" /><circle cx="18" cy="7" r="2" /><circle cx="12" cy="17" r="2" /><path d="M8 8l3 7" /><path d="M16 8l-3 7" /><path d="M8 7h8" />`,
    AI: `<path d="M12 3v3" /><path d="M12 18v3" /><path d="M3 12h3" /><path d="M18 12h3" /><rect x="7" y="7" width="10" height="10" rx="2" /><path d="M10 14l2-5 2 5" /><path d="M10.8 12.5h2.4" />`,
    Documentation: `<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5v-16Z" /><path d="M8 7h8" /><path d="M8 11h8" />`,
    Sitemap: `<path d="M12 4v5" /><path d="M6 14v-3h12v3" /><rect x="9" y="2" width="6" height="4" rx="1" /><rect x="3" y="14" width="6" height="6" rx="1" /><rect x="15" y="14" width="6" height="6" rx="1" />`,
    Privacy: `<rect x="5" y="10" width="14" height="10" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" />`,
    "Privacy Policies": `<rect x="5" y="10" width="14" height="10" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" />`,
    Terms: `<path d="M7 3h7l4 4v14H7V3Z" /><path d="M14 3v5h5" /><path d="M10 12h6" /><path d="M10 16h6" />`,
    "Terms of Use": `<path d="M7 3h7l4 4v14H7V3Z" /><path d="M14 3v5h5" /><path d="M10 12h6" /><path d="M10 16h6" />`,
    Contact: `<rect x="4" y="6" width="16" height="12" rx="2" /><path d="m4 8 8 6 8-6" />`,
    Source: `<circle cx="6" cy="6" r="2" /><circle cx="18" cy="18" r="2" /><circle cx="6" cy="18" r="2" /><path d="M6 8v8" /><path d="M8 18h6a4 4 0 0 0 4-4V8" />`,
    "Source code": `<circle cx="6" cy="6" r="2" /><circle cx="18" cy="18" r="2" /><circle cx="6" cy="18" r="2" /><path d="M6 8v8" /><path d="M8 18h6a4 4 0 0 0 4-4V8" />`,
    GitHub: `<circle cx="6" cy="6" r="2" /><circle cx="18" cy="18" r="2" /><circle cx="6" cy="18" r="2" /><path d="M6 8v8" /><path d="M8 18h6a4 4 0 0 0 4-4V8" />`,
    "Try online": `<path d="M5 5h14v14H5z" /><path d="M9 9h6" /><path d="M9 13h4" /><path d="m14 16 3-3-3-3" />`,
    Donate: `<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z" />`,
    Donations: `<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z" />`,
    Sponsors: `<path d="m12 3 2.7 5.5 6 .9-4.3 4.2 1 6L12 16.8 6.6 19.6l1-6L3.3 9.4l6-.9L12 3Z" />`,
    Expenses: `<path d="M4 19V5" /><path d="M4 19h16" /><path d="M8 16v-4" /><path d="M12 16V8" /><path d="M16 16v-6" />`,
    LinkedIn: `<rect x="4" y="4" width="16" height="16" rx="2" /><path d="M8 11v5" /><path d="M8 8h.01" /><path d="M12 16v-5" /><path d="M16 16v-3a2 2 0 0 0-4 0" />`,
};
function getSiteIconPath(label) {
    return siteIconPaths[label];
}
function createSiteIcon(className, icon) {
    const iconEl = document.createElement("span");
    iconEl.className = className;
    iconEl.setAttribute("aria-hidden", "true");
    iconEl.innerHTML = `<svg viewBox="0 0 24 24" focusable="false">${icon}</svg>`;
    return iconEl;
}
async function initNavigation() {
    await loadHeaderIncludes();
    initHeaderEdge();
    initDonationModal();
    const toggle = query("[data-nav-toggle]");
    const links = query("[data-nav-links]");
    if (!toggle || !links)
        return;
    queryAll(".nav-links a").forEach((link) => {
        const label = link.textContent?.trim() ?? "";
        const icon = siteIconPaths[label];
        if (!icon || link.querySelector(".header-link-icon"))
            return;
        link.prepend(createSiteIcon("header-link-icon", icon));
    });
    // Wayfinding: the link for the section you are in stays highlighted.
    const here = window.location.pathname;
    queryAll(".nav-links a").forEach((link) => {
        const path = link.getAttribute("href") ?? "";
        if (path !== "/" && here.startsWith(path))
            link.setAttribute("aria-current", "page");
    });
    const setMenu = (open) => {
        links.classList.toggle("open", open);
        toggle.setAttribute("aria-expanded", String(open));
    };
    toggle.addEventListener("click", () => setMenu(!links.classList.contains("open")));
    links.addEventListener("click", (event) => {
        if (event.target.closest("a"))
            setMenu(false);
    });
    // Never trap the user: Escape or a tap outside closes the menu.
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && links.classList.contains("open")) {
            setMenu(false);
            toggle.focus();
        }
    });
    document.addEventListener("pointerdown", (event) => {
        const target = event.target;
        if (links.classList.contains("open") && !links.contains(target) && !toggle.contains(target)) {
            setMenu(false);
        }
    });
}
/** The header is a floating material: its edge appears only once content scrolls under it. */
function initHeaderEdge() {
    const header = query("[data-header]");
    if (!header)
        return;
    let queued = false;
    const update = () => {
        queued = false;
        header.classList.toggle("is-scrolled", window.scrollY > 4);
    };
    window.addEventListener("scroll", () => {
        if (!queued) {
            queued = true;
            requestAnimationFrame(update);
        }
    }, { passive: true });
    update();
}
function initDonationModal() {
    const modal = query("[data-donate-modal]");
    if (!modal)
        return;
    const iframe = modal.querySelector("#haWidgetLight");
    const openers = queryAll("[data-donate-open]");
    let lastFocused = null;
    const isOpen = () => !modal.hasAttribute("hidden");
    const setWidgetSource = (opener) => {
        if (!iframe)
            return;
        const requested = opener.dataset.haSrc ?? iframe.dataset.haSrc;
        if (requested && iframe.getAttribute("src") !== requested) {
            iframe.removeAttribute("height");
            iframe.src = requested;
        }
    };
    const dialog = modal.querySelector(".donate-modal-dialog");
    const grabber = modal.querySelector("[data-donate-grabber]");
    // On phones the dialog is a bottom sheet that can be dragged away.
    const sheetQuery = window.matchMedia("(max-width: 640px)");
    const sheetOffset = new Spring(0, (y) => {
        if (dialog)
            dialog.style.transform = y ? `translate3d(0, ${y}px, 0)` : "";
        // The scrim fades with the sheet, so the page comes back as it goes away.
        const height = dialog?.offsetHeight || 1;
        modal.style.setProperty("--sheet-progress", String(Math.max(0, 1 - y / height)));
    });
    const finishClose = () => {
        modal.setAttribute("hidden", "");
        modal.removeAttribute("data-state");
        modal.style.removeProperty("--sheet-progress");
        document.body.classList.remove("donate-modal-open");
        lastFocused?.focus();
    };
    const openModal = (opener) => {
        lastFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        sheetOffset.set(0);
        modal.removeAttribute("hidden");
        // The dialog grows out of the button that opened it (a sheet keeps its bottom origin).
        if (dialog && !sheetQuery.matches) {
            const from = opener.getBoundingClientRect();
            const box = dialog.getBoundingClientRect();
            dialog.style.transformOrigin = `${from.left + from.width / 2 - box.left}px ${from.top + from.height / 2 - box.top}px`;
        }
        else {
            dialog?.style.removeProperty("transform-origin");
        }
        modal.dataset.state = "open";
        document.body.classList.add("donate-modal-open");
        setWidgetSource(opener);
        modal.querySelector(".donate-modal-close")?.focus({ preventScroll: true });
    };
    const closeModal = (velocity = 0) => {
        if (!isOpen() || modal.dataset.state === "closing")
            return;
        modal.dataset.state = "closing";
        if (sheetQuery.matches && dialog && !reducedMotion()) {
            // Leave the way it came in: down, continuing the finger's speed.
            sheetOffset.to(dialog.offsetHeight + 24, { damping: 1, response: 0.3, velocity, onRest: finishClose });
            return;
        }
        if (reducedMotion()) {
            finishClose();
            return;
        }
        window.setTimeout(() => {
            if (modal.dataset.state === "closing")
                finishClose();
        }, 200);
    };
    openers.forEach((button) => button.addEventListener("click", () => openModal(button)));
    Array.from(modal.querySelectorAll("[data-donate-close]")).forEach((closer) => closer.addEventListener("click", () => closeModal()));
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && isOpen())
            closeModal();
    });
    if (!dialog || !grabber)
        return;
    // Drag the sheet's top edge: it tracks the finger 1:1, resists upward, and on
    // release a flick is projected forward to decide between closing and staying.
    const tracker = new VelocityTracker();
    let startY = 0;
    let startOffset = 0;
    let dragging = false;
    grabber.addEventListener("pointerdown", (event) => {
        if (!sheetQuery.matches || !isOpen())
            return;
        dragging = true;
        grabber.setPointerCapture(event.pointerId);
        // Grab the sheet where it is now, even mid-animation.
        if (modal.dataset.state === "closing")
            modal.dataset.state = "open";
        startOffset = sheetOffset.value;
        startY = event.clientY;
        sheetOffset.set(startOffset);
        tracker.reset();
        tracker.add(startOffset);
    });
    grabber.addEventListener("pointermove", (event) => {
        if (!dragging)
            return;
        const raw = startOffset + event.clientY - startY;
        const offset = raw < 0 ? rubberband(raw, dialog.offsetHeight) : raw;
        sheetOffset.set(offset);
        tracker.add(offset);
    });
    const release = () => {
        if (!dragging)
            return;
        dragging = false;
        const velocity = tracker.velocity();
        const projected = sheetOffset.value + project(velocity, 0.99);
        if (projected > dialog.offsetHeight / 2) {
            closeModal(velocity);
        }
        else {
            // Settle back with a little bounce, because a flick preceded it.
            sheetOffset.to(0, { damping: 0.8, response: 0.3, velocity });
        }
    };
    grabber.addEventListener("pointerup", release);
    grabber.addEventListener("pointercancel", release);
}
/** Cards glow softly where the pointer is. Touch screens have no hover, so skip. */
function initPointerGlow() {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches)
        return;
    for (const card of queryAll(".h-card, .h-mission-card, .lx-person")) {
        card.addEventListener("pointermove", (event) => {
            const rect = card.getBoundingClientRect();
            card.style.setProperty("--glow-x", `${Math.round(event.clientX - rect.left)}px`);
            card.style.setProperty("--glow-y", `${Math.round(event.clientY - rect.top)}px`);
        });
    }
}
function initReveal() {
    // Sections of the plain text pages join in, unless they are already on screen.
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        for (const section of queryAll(".lx-doc > section:not(.reveal)")) {
            if (section.getBoundingClientRect().top > window.innerHeight)
                section.classList.add("reveal");
        }
    }
    const elements = queryAll(".reveal");
    if (!("IntersectionObserver" in window)) {
        elements.forEach((element) => element.classList.add("visible"));
        return;
    }
    const observer = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
            if (entry.isIntersecting) {
                entry.target.classList.add("visible");
                observer.unobserve(entry.target);
            }
        });
    }, 
    // A fixed share would never be reached by a section taller than the screen.
    { rootMargin: "0px 0px -12% 0px" });
    elements.forEach((element) => observer.observe(element));
}
function initProductTeaser() {
    const teaser = query("[data-product-teaser]");
    if (!teaser)
        return;
    const shell = teaser.closest(".product-preview-shell") ?? document.body;
    const fileButtons = queryAll("[data-teaser-file]");
    const modeButtons = queryAll("[data-teaser-mode]");
    const annotationCards = Array.from(shell.querySelectorAll("[data-teaser-annotation]"));
    const notes = Array.from(shell.querySelectorAll("[data-teaser-notes] article"));
    const code = shell.querySelector("[data-teaser-code]");
    const tab = shell.querySelector("[data-teaser-tab]");
    const location = shell.querySelector("[data-teaser-location]");
    const paperTitle = shell.querySelector("[data-teaser-paper-title]");
    const paperCopy = shell.querySelector("[data-teaser-paper-copy]");
    const status = shell.querySelector("[data-teaser-status]");
    const compile = shell.querySelector("[data-teaser-compile]");
    const files = {
        main: {
            tab: "main.tex",
            location: "~/Papers/latexdo-preview/main.tex",
            code: String.raw `\documentclass[11pt]{article}
\usepackage[margin=1in]{geometry}
\usepackage{microtype}
\usepackage{hyperref}

\title{LatexDo Preview}
\author{}
\date{\today}

\begin{document}
\maketitle
\section{Welcome}
LatexDo keeps source and PDF together.
\end{document}`,
            title: "Welcome",
            copy: "Source, project files, bibliography, diagnostics, and PDF preview stay in one focused desktop workspace.",
            annotation: "main",
        },
        references: {
            tab: "references.bib",
            location: "~/Papers/latexdo-preview/references.bib",
            code: String.raw `@misc{latexdo-preview,
  title = {LatexDo Preview},
  author = {LatexDo},
  year = {2026},
  url = {https://latexdo.org}
}

@article{local-first-writing,
  title = {Local-first academic writing},
  author = {Research Team},
  year = {2026}
}`,
            title: "References",
            copy: "Bibliography entries stay beside the paper so citation problems can be caught before submission.",
            annotation: "main",
        },
        notes: {
            tab: "sections/notes.tex",
            location: "~/Papers/latexdo-preview/sections/notes.tex",
            code: String.raw `% Reviewer notes
% - Clarify contribution in introduction.
% - Check BibTeX capitalization.
% - Move limitation paragraph to discussion.

\paragraph{Rebuttal plan}
Respond to each reviewer comment with the exact
source section and the compiled PDF visible.`,
            title: "Review notes",
            copy: "Reviewer comments, rebuttal notes, and source edits can stay connected to the paper context.",
            annotation: "review",
        },
    };
    function setAnnotation(name) {
        annotationCards.forEach((card) => {
            card.classList.toggle("active", card.dataset.teaserAnnotation === name);
        });
    }
    function setFile(name) {
        const file = files[name] ?? files.main;
        fileButtons.forEach((button) => {
            button.classList.toggle("active", button.dataset.teaserFile === name);
        });
        if (code)
            code.textContent = file.code;
        if (tab)
            tab.textContent = file.tab;
        if (location)
            location.textContent = file.location;
        if (paperTitle)
            paperTitle.textContent = file.title;
        if (paperCopy)
            paperCopy.textContent = file.copy;
        setAnnotation(file.annotation);
    }
    function setMode(name) {
        const modeIndex = name === "reviewer" ? 1 : name === "rebuttal" ? 2 : 0;
        modeButtons.forEach((button) => {
            button.classList.toggle("active", button.dataset.teaserMode === name);
        });
        notes.forEach((note, index) => note.classList.toggle("active", index === modeIndex));
        setAnnotation(name === "author" ? "source" : "review");
    }
    fileButtons.forEach((button) => {
        button.addEventListener("click", () => setFile(button.dataset.teaserFile ?? "main"));
    });
    modeButtons.forEach((button) => {
        button.addEventListener("click", () => setMode(button.dataset.teaserMode ?? "author"));
    });
    compile?.addEventListener("click", () => {
        teaser.classList.remove("is-compiled");
        status?.classList.add("is-busy");
        if (status)
            status.textContent = "Compiling...";
        setAnnotation("local");
        window.setTimeout(() => {
            teaser.classList.add("is-compiled");
            status?.classList.remove("is-busy");
            if (status)
                status.textContent = "PDF ready";
        }, 620);
    });
}
function renderDownloadFallback(container) {
    container.innerHTML = `
    <article class="download-card">
      <h3>Downloads page</h3>
      <p>Open the direct downloads page for macOS and Windows installers.</p>
      <a class="button primary" href="/downloads/">View downloads</a>
    </article>
    <article class="download-card">
      <h3>Update manifest</h3>
      <p>The desktop app checks the public manifest for update information.</p>
      <a class="button secondary" href="/downloads/manifest.json">View manifest</a>
    </article>
    <article class="download-card">
      <h3>Checksums</h3>
      <p>Verify installer integrity with SHA-256 checksums from the website.</p>
      <a class="button secondary" href="/downloads/SHA256SUMS.txt">View checksums</a>
    </article>`;
}
async function initDownloads() {
    const container = query("#download-grid");
    if (!container)
        return;
    try {
        const response = await fetch("/downloads/manifest.json", {
            cache: "no-store",
        });
        if (!response.ok)
            throw new Error(`Manifest returned ${response.status}`);
        const manifest = (await response.json());
        const files = Array.isArray(manifest.files) ? manifest.files : [];
        if (!files.length) {
            renderDownloadFallback(container);
            return;
        }
        container.innerHTML = files
            .map((file) => {
            const label = escapeHtml(file.label || file.id);
            const note = escapeHtml(file.note || `${file.platform} ${file.arch}`);
            const meta = escapeHtml(`${file.sizeLabel ?? formatBytes(file.size)} · ${formatDate(manifest.publishedAt)}`);
            const url = escapeHtml(file.url || `/downloads/files/${file.filename}`);
            return `<article class="download-card">
          <div>
            <h3>${label}</h3>
            <p>${note}</p>
            <small>${meta}</small>
          </div>
          <a class="button primary" href="${url}">Download</a>
        </article>`;
        })
            .join("");
    }
    catch {
        renderDownloadFallback(container);
    }
}
function getPlatformMeta(platform) {
    const normalized = platform.toLowerCase();
    if (platformMeta[normalized])
        return platformMeta[normalized];
    const label = normalized ? normalized[0].toUpperCase() + normalized.slice(1) : "Other";
    return {
        className: normalized,
        eyebrow: label,
        title: `${label} build`,
        icon: platformIcons.linux,
    };
}
function normalizeClientPlatform(value) {
    const normalized = value.toLowerCase();
    if (/(mac|macos)/.test(normalized))
        return "macos";
    if (/(win|windows)/.test(normalized))
        return "windows";
    if (/(linux|x11)/.test(normalized) && !/android/.test(normalized))
        return "linux";
    return null;
}
function normalizeClientArch(value, bitness = "") {
    const normalized = `${value} ${bitness}`.toLowerCase();
    if (/(arm|aarch64)/.test(normalized))
        return "arm64";
    if (/(x86|x64|amd64|wow64|win64|64)/.test(normalized))
        return "x64";
    return null;
}
function getNavigatorUAData() {
    return navigator.userAgentData ?? null;
}
function detectClientDeviceFromBrowser() {
    const uaData = getNavigatorUAData();
    const platformText = [
        uaData?.platform,
        navigator.platform,
        navigator.userAgent,
    ]
        .filter(Boolean)
        .join(" ");
    const platform = normalizeClientPlatform(platformText);
    return {
        platform,
        arch: platform === "macos" ? null : normalizeClientArch(platformText),
    };
}
async function detectClientDevice() {
    const basic = detectClientDeviceFromBrowser();
    const uaData = getNavigatorUAData();
    if (!uaData?.getHighEntropyValues)
        return basic;
    try {
        const values = await uaData.getHighEntropyValues([
            "architecture",
            "bitness",
            "platform",
        ]);
        return {
            platform: normalizeClientPlatform(values.platform ?? "") ?? basic.platform,
            arch: normalizeClientArch(values.architecture ?? "", values.bitness ?? "") ??
                basic.arch,
        };
    }
    catch {
        return basic;
    }
}
function getClientDeviceHint() {
    clientDeviceHintPromise ??= detectClientDevice();
    return clientDeviceHintPromise;
}
function getPlatformCardPlatform(card) {
    if (card.dataset.platform)
        return card.dataset.platform;
    return (platformOrder.find((platform) => {
        const className = getPlatformMeta(platform).className;
        return card.classList.contains(className);
    }) ?? null);
}
function setDownloadOptionDisabled(option, disabled) {
    if (disabled) {
        option.removeAttribute("href");
        option.removeAttribute("download");
        option.setAttribute("aria-disabled", "true");
        option.setAttribute("tabindex", "-1");
        option.classList.add("is-disabled");
        return;
    }
    option.removeAttribute("aria-disabled");
    option.removeAttribute("tabindex");
    option.classList.remove("is-disabled");
}
function applyDevicePlatformLimit(container, deviceHint) {
    const detectedPlatform = deviceHint?.platform ?? null;
    const cards = Array.from(container.querySelectorAll(".platform-download-card"));
    const shouldLimit = Boolean(detectedPlatform &&
        cards.some((card) => getPlatformCardPlatform(card) === detectedPlatform));
    container.classList.toggle("is-device-limited", shouldLimit);
    cards.forEach((card) => {
        const disabled = shouldLimit && getPlatformCardPlatform(card) !== detectedPlatform;
        card.classList.toggle("is-device-disabled", disabled);
        if (disabled) {
            card.setAttribute("aria-disabled", "true");
        }
        else {
            card.removeAttribute("aria-disabled");
        }
        card.querySelectorAll(".download-option").forEach((option) => {
            setDownloadOptionDisabled(option, disabled);
        });
        card.querySelectorAll(".mac-machine-input").forEach((input) => {
            input.disabled = disabled;
        });
    });
}
async function initDownloadPlatformLimits() {
    const containers = queryAll(".download-platform-grid");
    if (!containers.length)
        return;
    const deviceHint = await getClientDeviceHint();
    containers.forEach((container) => applyDevicePlatformLimit(container, deviceHint));
}
function getDownloadOptionLabel(file) {
    if (file.platform === "macos" && file.arch === "arm64")
        return "Apple Silicon";
    if (file.platform === "macos" && file.arch === "x64")
        return "Intel";
    if (file.arch)
        return `${file.label || file.platform} ${file.arch.toUpperCase()}`;
    return file.label || file.id;
}
function getInstallerType(file) {
    const extension = file.filename.split(".").pop();
    if (!extension)
        return "Installer";
    return `${extension.toUpperCase()} installer`;
}
/**
 * The release index stores absolute https://latexdo.org URLs. Following them
 * from a local or preview copy would jump to the live site, so links to this
 * site's own pages are reduced to a path on the current host.
 */
function toSitePath(url) {
    try {
        const parsed = new URL(url, window.location.href);
        if (parsed.hostname === "latexdo.org" || parsed.hostname === "www.latexdo.org") {
            return `${parsed.pathname}${parsed.search}${parsed.hash}`;
        }
    }
    catch {
        // Not a URL we understand; use it unchanged.
    }
    return url;
}
function getReleasePath(release) {
    return toSitePath(release.downloadsPage || `${release.tag}/`);
}
function getReleaseManifestPath(release) {
    return toSitePath(release.manifestUrl || `${release.tag}/manifest.json`);
}
function getReleaseChecksumsPath(release) {
    return toSitePath(release.checksumsUrl || `${release.tag}/SHA256SUMS.txt`);
}
function getReleaseGithubPath(release) {
    return release.githubReleaseUrl || `https://github.com/latexdo/latexdo-desktop/releases/tag/${release.tag}`;
}
function getShortCommit(release) {
    return (release.commit || "").slice(0, 12) || "Unknown";
}
function renderDownloadOption(file, extraClass = "", disabled = false) {
    const label = escapeHtml(getDownloadOptionLabel(file));
    const type = escapeHtml(getInstallerType(file));
    const size = escapeHtml(file.sizeLabel ?? formatBytes(file.size));
    const sha = file.sha256 ? `<span class="downloads-dev-link"> - SHA-256</span>` : "";
    const url = escapeHtml(file.url || file.filename);
    const className = ["download-option", extraClass, disabled ? "is-disabled" : ""]
        .filter(Boolean)
        .join(" ");
    const attributes = disabled ? `aria-disabled="true" tabindex="-1"` : `href="${url}" download`;
    return `<a class="${escapeHtml(className)}" ${attributes}>
              <strong>${label}</strong>
              <span>${type}</span>
              <em>${size}${sha}</em>
            </a>`;
}
function renderMacMachinePicker(files, deviceHint, disabled = false) {
    const appleSilicon = files.find((file) => file.arch === "arm64");
    const intel = files.find((file) => file.arch === "x64");
    if (!appleSilicon || !intel) {
        return `<div class="download-variant-row" aria-label="macOS build choices">
${files.map((file) => renderDownloadOption(file, "", disabled)).join("\n")}
            </div>`;
    }
    const preferIntel = deviceHint?.platform === "macos" && deviceHint.arch === "x64";
    const disabledAttribute = disabled ? " disabled" : "";
    return `<div class="mac-machine-picker" aria-label="macOS build choices">
              <input class="mac-machine-input" type="radio" name="mac-machine" id="mac-machine-apple-silicon"${preferIntel ? "" : " checked"}${disabledAttribute} />
              <input class="mac-machine-input" type="radio" name="mac-machine" id="mac-machine-intel"${preferIntel ? " checked" : ""}${disabledAttribute} />
              <div class="mac-machine-tabs" aria-label="Mac chip">
                <label for="mac-machine-apple-silicon">Apple Silicon</label>
                <label for="mac-machine-intel">Intel</label>
              </div>
              <div class="mac-machine-downloads">
${renderDownloadOption(appleSilicon, "mac-machine-option arm64", disabled)}
${renderDownloadOption(intel, "mac-machine-option x64", disabled)}
              </div>
            </div>`;
}
function renderPlatformDownloadChoices(platform, options, deviceHint, disabled = false) {
    if (platform === "macos")
        return renderMacMachinePicker(options, deviceHint, disabled);
    const meta = getPlatformMeta(platform);
    return `<div class="download-variant-row" aria-label="${escapeHtml(meta.eyebrow)} build choices">
${options.map((file) => renderDownloadOption(file, "", disabled)).join("\n")}
            </div>`;
}
function renderReleaseDownloads(container, release, deviceHint = null) {
    const files = Array.isArray(release.files) ? release.files : [];
    if (!files.length) {
        container.classList.remove("is-device-limited");
        container.innerHTML = `<article class="downloads-empty">
      <h2>No installers listed</h2>
      <p>This release tag does not include downloadable desktop installers.</p>
    </article>`;
        return;
    }
    const grouped = new Map();
    files.forEach((file) => {
        const platform = file.platform || "other";
        const group = grouped.get(platform) ?? [];
        group.push(file);
        grouped.set(platform, group);
    });
    const platforms = Array.from(grouped.keys()).sort((a, b) => {
        const aIndex = platformOrder.indexOf(a);
        const bIndex = platformOrder.indexOf(b);
        if (aIndex === -1 && bIndex === -1)
            return a.localeCompare(b);
        if (aIndex === -1)
            return 1;
        if (bIndex === -1)
            return -1;
        return aIndex - bIndex;
    });
    const detectedPlatform = deviceHint?.platform ?? null;
    const shouldLimit = Boolean(detectedPlatform && grouped.has(detectedPlatform));
    container.classList.toggle("is-device-limited", shouldLimit);
    container.innerHTML = platforms
        .map((platform) => {
        const meta = getPlatformMeta(platform);
        const options = grouped.get(platform) ?? [];
        const disabled = shouldLimit && detectedPlatform !== platform;
        const disabledClass = disabled ? " is-device-disabled" : "";
        const disabledAttribute = disabled ? ` aria-disabled="true"` : "";
        return `<article class="platform-download-card ${escapeHtml(meta.className)}${disabledClass}" data-platform="${escapeHtml(platform)}"${disabledAttribute}>
            <div class="platform-card-top">
              <span class="platform-logo-shell">${meta.icon}</span>
              <div>
                <p class="eyebrow">${escapeHtml(meta.eyebrow)}</p>
                <h2>${escapeHtml(meta.title)}</h2>
              </div>
            </div>
            ${renderPlatformDownloadChoices(platform, options, deviceHint, disabled)}
          </article>`;
    })
        .join("");
}
function getReleaseGroupLabel(release) {
    const version = release.version || release.tag.replace(/-build\..*$/, "");
    return version.startsWith("v") ? version : `v${version}`;
}
function groupReleasesByVersion(releases) {
    const groups = new Map();
    releases.forEach((release, index) => {
        const label = getReleaseGroupLabel(release);
        const items = groups.get(label) ?? [];
        items.push({ release, index });
        groups.set(label, items);
    });
    return Array.from(groups.entries()).map(([label, items]) => ({ label, items }));
}
function renderReleaseBuildItem(release, index) {
    const latest = index === 0 ? " - latest" : "";
    const tag = escapeHtml(release.tag);
    const publishedAt = escapeHtml(formatDate(release.publishedAt));
    const commit = escapeHtml(getShortCommit(release));
    const releasePath = escapeHtml(getReleasePath(release));
    const manifestPath = escapeHtml(getReleaseManifestPath(release));
    const checksumsPath = escapeHtml(getReleaseChecksumsPath(release));
    const githubPath = escapeHtml(getReleaseGithubPath(release));
    return `<article class="release-item">
              <button class="release-build-button" type="button" data-release-index="${index}">
                <strong>${tag}</strong>
                <span>${publishedAt}${latest} - ${commit}</span>
              </button>
              <nav aria-label="${tag} release links">
                <a href="${releasePath}">Downloads</a>
                <a href="${manifestPath}">Manifest</a>
                <a href="${checksumsPath}">Checksums</a>
                <a href="${githubPath}">GitHub</a>
              </nav>
            </article>`;
}
function renderReleaseGroups(releases) {
    return groupReleasesByVersion(releases)
        .map((group, groupIndex) => {
        const buildCount = group.items.length;
        const latest = groupIndex === 0 ? " - latest series" : "";
        return `<details class="release-group">
              <summary>
                <span class="release-group-arrow" aria-hidden="true"></span>
                <span class="release-group-title">
                  <strong>${escapeHtml(group.label)}</strong>
                  <small>${buildCount} build${buildCount === 1 ? "" : "s"}${latest}</small>
                </span>
              </summary>
              <div class="release-list">
                ${group.items.map((item) => renderReleaseBuildItem(item.release, item.index)).join("")}
              </div>
            </details>`;
    })
        .join("");
}
function readReleaseHash() {
    const hash = window.location.hash.slice(1);
    if (!hash)
        return null;
    try {
        return decodeURIComponent(hash);
    }
    catch {
        return hash;
    }
}
async function initReleaseSwitcher() {
    const switcher = query("[data-release-switcher]");
    const groups = query("[data-release-groups]");
    const downloads = query("[data-release-downloads]");
    if (!switcher || !groups || !downloads)
        return;
    const source = switcher.dataset.releasesSrc || "/downloads/releases.json";
    const downloadsContainer = downloads;
    const deviceHint = await getClientDeviceHint();
    try {
        const response = await fetch(source, { cache: "no-store" });
        if (!response.ok)
            throw new Error(`Releases returned ${response.status}`);
        const index = (await response.json());
        const releases = Array.isArray(index.releases) ? index.releases : [];
        if (!releases.length)
            throw new Error("No releases");
        groups.innerHTML = renderReleaseGroups(releases);
        const buttons = queryAll(".release-build-button");
        function selectRelease(index, updateHash = true, openGroup = true) {
            const release = releases[index];
            const button = buttons.find((candidate) => Number(candidate.dataset.releaseIndex) === index);
            if (!release || !button)
                return;
            buttons.forEach((buildButton) => {
                const selected = Number(buildButton.dataset.releaseIndex) === index;
                buildButton.setAttribute("aria-current", String(selected));
                buildButton.closest(".release-item")?.classList.toggle("is-selected", selected);
            });
            renderReleaseDownloads(downloadsContainer, release, deviceHint);
            if (openGroup) {
                button.closest("details")?.setAttribute("open", "");
                button.scrollIntoView({ block: "nearest" });
            }
            if (updateHash) {
                const url = new URL(window.location.href);
                url.hash = encodeURIComponent(release.tag);
                window.history.replaceState(null, "", url);
            }
        }
        buttons.forEach((button) => {
            button.addEventListener("click", () => {
                const releaseIndex = Number(button.dataset.releaseIndex);
                if (Number.isInteger(releaseIndex))
                    selectRelease(releaseIndex);
            });
        });
        groups.addEventListener("keydown", (event) => {
            if (event.key !== "ArrowUp" && event.key !== "ArrowDown")
                return;
            const selectedIndex = buttons.findIndex((button) => button.getAttribute("aria-current") === "true");
            const delta = event.key === "ArrowDown" ? 1 : -1;
            const nextIndex = Math.min(Math.max(selectedIndex + delta, 0), releases.length - 1);
            if (nextIndex !== selectedIndex) {
                event.preventDefault();
                selectRelease(nextIndex);
                buttons
                    .find((button) => Number(button.dataset.releaseIndex) === nextIndex)
                    ?.focus();
            }
        });
        const requestedTag = readReleaseHash();
        const initialIndex = requestedTag
            ? releases.findIndex((release) => release.tag === requestedTag)
            : 0;
        selectRelease(initialIndex >= 0 ? initialIndex : 0, false, requestedTag !== null);
    }
    catch {
        groups.innerHTML = `<p class="release-loading">Release builds could not load. Use releases.json directly.</p>`;
    }
}
function initDevMode() {
    const toggle = query("#dev-mode-toggle");
    if (!toggle)
        return;
    const sync = () => {
        document.body.classList.toggle("dev-mode-on", toggle.checked);
    };
    sync();
    toggle.addEventListener("change", sync);
}
function parseCsv(text) {
    const rows = [];
    let row = [];
    let value = "";
    let quoted = false;
    for (let index = 0; index < text.length; index += 1) {
        const char = text[index];
        const next = text[index + 1];
        if (char === '"' && quoted && next === '"') {
            value += '"';
            index += 1;
            continue;
        }
        if (char === '"') {
            quoted = !quoted;
            continue;
        }
        if (char === "," && !quoted) {
            row.push(value.trim());
            value = "";
            continue;
        }
        if ((char === "\n" || char === "\r") && !quoted) {
            if (char === "\r" && next === "\n")
                index += 1;
            row.push(value.trim());
            if (row.some(Boolean))
                rows.push(row);
            row = [];
            value = "";
            continue;
        }
        value += char;
    }
    row.push(value.trim());
    if (row.some(Boolean))
        rows.push(row);
    return rows;
}
function parseExpenseRows(text) {
    const rows = parseCsv(text);
    const headers = rows.shift()?.map((header) => header.toLowerCase()) ?? [];
    const categoryIndex = headers.indexOf("category");
    const itemIndex = headers.indexOf("line item");
    const monthlyIndex = headers.indexOf("monthly eur");
    const whyIndex = headers.indexOf("why");
    return rows
        .map((row) => ({
        category: row[categoryIndex] || "Other",
        item: row[itemIndex] || "Expense",
        monthlyEur: Number(row[monthlyIndex] || 0),
        why: row[whyIndex] || "",
    }))
        .filter((row) => Number.isFinite(row.monthlyEur));
}
function renderExpensesTable(container, rows) {
    const total = rows.reduce((sum, row) => sum + row.monthlyEur, 0);
    container.innerHTML = `<table class="expenses-table">
      <thead>
        <tr>
          <th>Category</th>
          <th>Line item</th>
          <th>Monthly EUR</th>
          <th>Why</th>
        </tr>
      </thead>
      <tbody>
        ${rows
        .map((row) => `<tr>
              <td>${escapeHtml(row.category)}</td>
              <td>${escapeHtml(row.item)}</td>
              <td>${escapeHtml(formatEur(row.monthlyEur))}</td>
              <td>${escapeHtml(row.why)}</td>
            </tr>`)
        .join("")}
      </tbody>
      <tfoot>
        <tr>
          <th colspan="2">Estimated monthly total</th>
          <td>${escapeHtml(formatEur(total))}</td>
          <td aria-hidden="true"></td>
        </tr>
      </tfoot>
    </table>`;
}
async function initExpensesTable() {
    const container = query("[data-expenses-table]");
    if (!container)
        return;
    const source = container.dataset.expensesSrc || "expenses.csv";
    try {
        const response = await fetch(source, { cache: "no-store" });
        if (!response.ok)
            throw new Error(`Expenses returned ${response.status}`);
        const rows = parseExpenseRows(await response.text());
        if (!rows.length)
            throw new Error("No expenses");
        renderExpensesTable(container, rows);
    }
    catch {
        container.innerHTML = `<p class="expenses-loading">
      Expenses could not load. Open <a href="${escapeHtml(source)}">expenses.csv</a> directly.
    </p>`;
    }
}
function initCopyCommands() {
    const buttons = queryAll(".copy-btn");
    buttons.forEach((btn) => {
        btn.addEventListener("click", async () => {
            const command = btn.parentElement?.querySelector("code")?.textContent;
            if (!command)
                return;
            try {
                await navigator.clipboard.writeText(command);
                btn.classList.add("copied");
                btn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
                setTimeout(() => {
                    btn.classList.remove("copied");
                    btn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;
                }, 2000);
            }
            catch {
                // Clipboard not available
            }
        });
    });
}
function initTheme() {
    const toggle = document.querySelector("[data-theme-toggle]");
    const html = document.documentElement;
    const saved = localStorage.getItem("theme");
    if (saved === "bw") {
        html.setAttribute("data-theme", "bw");
    }
    toggle?.addEventListener("click", () => {
        const isBw = html.getAttribute("data-theme") === "bw";
        if (isBw) {
            html.removeAttribute("data-theme");
            localStorage.setItem("theme", "");
        }
        else {
            html.setAttribute("data-theme", "bw");
            localStorage.setItem("theme", "bw");
        }
    });
}
// Partials are cached for the session, so the next page can show its header
// and footer in the same frame as its content. Without this, a page would
// first paint without them and they would pop in once fetched, which breaks
// the seamless transition between pages.
const partialCachePrefix = "latexdo:partial:";
function readCachedPartial(source) {
    try {
        return sessionStorage.getItem(partialCachePrefix + source);
    }
    catch {
        return null;
    }
}
function writeCachedPartial(source, html) {
    try {
        sessionStorage.setItem(partialCachePrefix + source, html);
    }
    catch {
        // Storage can be full or blocked; the partial is simply fetched next time.
    }
}
const partialSources = [
    ["data-header-src", "/partials/header.html", 'class="site-header"'],
    ["data-footer-src", "/partials/footer.html", 'class="site-footer"'],
];
/** Swap placeholders for cached partials synchronously, before the first paint. */
function injectCachedPartials() {
    for (const [attribute, defaultSource, requiredHtml] of partialSources) {
        for (const placeholder of queryAll(`[${attribute}]`)) {
            const html = readCachedPartial(placeholder.getAttribute(attribute) || defaultSource);
            if (html?.includes(requiredHtml))
                placeholder.outerHTML = html;
        }
    }
}
async function fetchPartial(source, requiredHtml) {
    const fallbackSource = source.endsWith(".html") ? source.slice(0, -".html".length) : `${source}.html`;
    // The host serves partials without ".html" and redirects the long form,
    // so the short form is tried first to save a round trip.
    const candidates = source.endsWith(".html") ? [fallbackSource, source] : [source, fallbackSource];
    for (const candidate of candidates) {
        try {
            const response = await fetch(candidate);
            if (!response.ok)
                continue;
            const includeHtml = (await response.text()).trim();
            if (includeHtml.includes(requiredHtml)) {
                writeCachedPartial(source, includeHtml);
                return includeHtml;
            }
        }
        catch {
            // A later candidate may still work.
        }
    }
    return null;
}
async function loadHtmlIncludes(sourceAttribute, defaultSource, requiredHtml) {
    const placeholders = queryAll(`[${sourceAttribute}]`);
    if (!placeholders.length) {
        // Already shown from the cache: refresh the cache for the next page.
        void fetchPartial(defaultSource, requiredHtml);
        return;
    }
    await Promise.all(placeholders.map(async (placeholder) => {
        const html = await fetchPartial(placeholder.getAttribute(sourceAttribute) || defaultSource, requiredHtml);
        // Keep the placeholder in the page if every candidate failed.
        if (html)
            placeholder.outerHTML = html;
    }));
}
function loadHeaderIncludes() {
    return loadHtmlIncludes(...partialSources[0]);
}
function loadFooterIncludes() {
    return loadHtmlIncludes(...partialSources[1]);
}
async function initFooter() {
    await loadFooterIncludes();
    const year = new Date().getFullYear();
    const el = document.querySelector("#copyright") ?? document.querySelector("#copyright-year");
    if (el)
        el.textContent = String(year);
    queryAll(".site-footer h5").forEach((heading) => {
        const label = heading.textContent?.trim() ?? "";
        const icon = getSiteIconPath(label);
        if (!icon || heading.querySelector(".footer-heading-icon"))
            return;
        heading.prepend(createSiteIcon("footer-heading-icon", icon));
    });
    queryAll(".site-footer nav a, .footer-static-link").forEach((link) => {
        const label = link.textContent?.trim() ?? "";
        const icon = getSiteIconPath(label);
        if (!icon || link.querySelector(".footer-link-icon"))
            return;
        link.prepend(createSiteIcon("footer-link-icon", icon));
    });
    initFooterSections();
}
/**
 * On phones the footer's link groups collapse into sections that open on tap,
 * as on apple.com, so the page doesn't end with a long wall of links. On
 * wider screens every group stays open and the headings are plain text.
 */
function initFooterSections() {
    const phone = window.matchMedia("(max-width: 640px)");
    const groups = queryAll(".footer-grid > div").filter((group) => group.querySelector(":scope > h5") && group.querySelector(":scope > nav"));
    groups.forEach((group, index) => {
        const nav = group.querySelector(":scope > nav");
        if (nav)
            nav.id ||= `footer-section-${index}`;
    });
    // Headings become buttons only on phones; elsewhere they stay plain text.
    const sync = () => {
        for (const group of groups) {
            const heading = group.querySelector(":scope > h5");
            const nav = group.querySelector(":scope > nav");
            if (!heading || !nav)
                continue;
            const button = heading.querySelector(".footer-section-toggle");
            if (phone.matches && !button) {
                const toggle = document.createElement("button");
                toggle.type = "button";
                toggle.className = "footer-section-toggle";
                toggle.setAttribute("aria-controls", nav.id);
                toggle.setAttribute("aria-expanded", String(group.classList.contains("is-open")));
                toggle.append(...Array.from(heading.childNodes));
                heading.append(toggle);
                toggle.addEventListener("click", () => {
                    const open = toggle.getAttribute("aria-expanded") !== "true";
                    toggle.setAttribute("aria-expanded", String(open));
                    group.classList.toggle("is-open", open);
                });
            }
            else if (!phone.matches && button) {
                heading.replaceChildren(...Array.from(button.childNodes));
            }
        }
    };
    phone.addEventListener("change", sync);
    sync();
}
// Public Turnstile site key from the Cloudflare dashboard (Turnstile > Add widget).
// The matching secret key is the worker's TURNSTILE_SECRET_KEY.
const TURNSTILE_SITE_KEY = "0x4AAAAAAFY-UJNKo7m_2CHn";
let turnstileScript = null;
function loadTurnstile() {
    turnstileScript ??= new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.onload = () => {
            const api = window.turnstile;
            if (api)
                resolve(api);
            else
                reject(new Error("Turnstile unavailable"));
        };
        script.onerror = () => {
            turnstileScript = null;
            reject(new Error("Turnstile unavailable"));
        };
        document.head.append(script);
    });
    return turnstileScript;
}
function showEmailAddresses(addresses) {
    queryAll("button[data-email]").forEach((button) => {
        const address = addresses[button.dataset.email ?? ""];
        if (!address)
            return;
        const link = document.createElement("a");
        link.href = `mailto:${address}`;
        link.textContent = address;
        if (button.classList.contains("lx-button"))
            link.className = "lx-button";
        const check = button.nextElementSibling;
        if (check?.classList.contains("email-check"))
            check.remove();
        button.replaceWith(link);
    });
}
// Addresses are not in the pages: they come from the worker only after the
// visitor passes a Turnstile check, so bots cannot collect them.
function initEmailReveal() {
    queryAll("button[data-email]").forEach((button) => {
        button.addEventListener("click", async () => {
            if (button.disabled)
                return;
            button.disabled = true;
            const label = button.textContent;
            button.textContent = "Checking you are human…";
            const check = document.createElement("span");
            check.className = "email-check";
            check.setAttribute("role", "status");
            button.after(check);
            const fail = (message) => {
                button.disabled = false;
                button.textContent = label;
                check.textContent = message;
            };
            if (!TURNSTILE_SITE_KEY) {
                fail("Email addresses are temporarily unavailable.");
                return;
            }
            try {
                const turnstile = await loadTurnstile();
                const widget = turnstile.render(check, {
                    sitekey: TURNSTILE_SITE_KEY,
                    callback: async (token) => {
                        try {
                            const response = await fetch("/api/email", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ token }),
                            });
                            if (!response.ok)
                                throw new Error(String(response.status));
                            const { addresses } = (await response.json());
                            showEmailAddresses(addresses);
                        }
                        catch {
                            turnstile.remove(widget);
                            fail("Verification failed. Please try again.");
                        }
                    },
                    "error-callback": () => {
                        turnstile.remove(widget);
                        fail("Verification failed. Please try again.");
                    },
                    "expired-callback": () => {
                        turnstile.remove(widget);
                        fail("Verification expired. Please try again.");
                    },
                });
            }
            catch {
                fail("The verification service could not load. Please try again.");
            }
        });
    });
}
/**
 * Moving between pages should feel like one app, not a reload. Supporting
 * browsers prerender a same-site page as soon as the pointer rests on its link
 * (or a finger touches it), so it is ready the moment the click lands; the
 * cross-document view transition in style.css then blends the two pages.
 */
function initInstantNavigation() {
    if (!HTMLScriptElement.supports?.("speculationrules"))
        return;
    const rules = document.createElement("script");
    rules.type = "speculationrules";
    rules.textContent = JSON.stringify({
        prerender: [
            {
                where: {
                    and: [
                        { href_matches: "/*" },
                        // Never prerender files, feeds or the API: only pages.
                        {
                            not: {
                                href_matches: [
                                    "/api/*",
                                    "/*.dmg",
                                    "/*.exe",
                                    "/*.AppImage",
                                    "/*.zip",
                                    "/*.json",
                                    "/*.xml",
                                    "/*.csv",
                                    "/*.txt",
                                    "/*.pem",
                                ],
                            },
                        },
                        { not: { selector_matches: "[download], [target=_blank], [rel~=nofollow]" } },
                    ],
                },
                eagerness: "moderate",
            },
        ],
    });
    document.head.append(rules);
}
function init() {
    initInstantNavigation();
    initConsent();
    initEmailReveal();
    void initNavigation();
    initReveal();
    initPointerGlow();
    initProductDemo();
    initProductTeaser();
    initDevMode();
    void initDownloads();
    void initDownloadPlatformLimits();
    void initReleaseSwitcher();
    void initExpensesTable();
    initCopyCommands();
    initTheme();
    void initFooter();
}
injectCachedPartials();
if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
}
else {
    init();
}
