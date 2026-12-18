import { getSiteDataItemId } from "../shared/item-identity.js";
import { canAnimate, playMotion, waitForExit } from "./popup-motion.js";

// Rows have a fixed height. Only animate the slice below the sticky header.
function visibleRows(body) {
  if (!canAnimate(body) || !body.rows.length) return [];
  const viewport = body.closest(".table-wrap");
  const height = body.rows[0].offsetHeight;
  if (!height) return [];
  const first = Math.floor(viewport.scrollTop / height);
  const header = body.parentElement.tHead.offsetHeight;
  const last = Math.ceil((viewport.scrollTop + viewport.clientHeight - header) / height);
  const rows = [];
  for (let i = first; i < Math.min(last, body.rows.length); i++) rows.push(body.rows[i]);
  return rows;
}

export function animateDeletedRows(body, ids) {
  if (!ids.length) return;
  const deleted = new Set(ids);
  const animations = visibleRows(body)
    .filter(row => deleted.has(row.dataset.itemId))
    .map((row, index) => playMotion(row, "row-delete", [
      { opacity: 1, transform: "translateX(0)" },
      { opacity: 0, transform: "translateX(-4px)" }
    ], { duration: 125, delay: Math.min(index * 18, 80), fill: "forwards" }));
  return waitForExit(animations, 240);
}

export function showUndoFeedback(body, items, historyEntry) {
  playMotion(historyEntry, "history-undo", [
    { opacity: 1 }, { opacity: .4 }, { opacity: 1 }
  ], { duration: 300 });
  const restored = new Set(items.filter(item => item.before && item.after === null)
    .map(item => getSiteDataItemId(item.kind, item.before)));
  if (!restored.size) return;
  for (const row of visibleRows(body)) {
    if (!restored.has(row.dataset.itemId)) continue;
    playMotion(row, "row-restore", [
      { opacity: 0, transform: "translateX(-4px)" },
      { opacity: 1, transform: "translateX(0)" }
    ], { duration: 280 });
  }
}

export function captureFilterRows(body) {
  const rows = visibleRows(body);
  if (!rows.length) return null;
  const viewport = body.closest(".table-wrap");
  return {
    rows,
    left: viewport.scrollLeft,
    scrollTop: viewport.scrollTop,
    top: rows[0].getBoundingClientRect().top - viewport.getBoundingClientRect().top
  };
}

export function animateFilterRows(body, previous, matches, empty) {
  if (!canAnimate(body)) return;
  const viewport = body.closest(".table-wrap");
  const current = visibleRows(body);
  const sameScroll = previous && previous.scrollTop === viewport.scrollTop;
  const replaced = index => !sameScroll || previous.rows[index]?.dataset.itemId !== current[index]?.dataset.itemId;
  const after = new Set(matches.map(row => row.id));
  const exited = previous?.rows.some(row => !after.has(row.dataset.itemId));
  if (exited) {
    // The real table is already interactive. Reuse only detached viewport rows
    // for the short fade, keeping blank slots where matches were retained.
    const layer = document.createElement("div");
    layer.className = "filter-exit";
    layer.inert = true;
    const table = document.createElement("table");
    table.style.marginTop = previous.top + "px";
    const fading = table.createTBody();
    for (const row of previous.rows) {
      if (after.has(row.dataset.itemId)) row.style.visibility = "hidden";
      fading.append(row);
    }
    layer.append(table);
    viewport.after(layer);
    layer.scrollLeft = previous.left;
    const fade = playMotion(layer, "filter-exit", { opacity: [.8, 0] }, { duration: 60, fill: "forwards" });
    const remove = () => {
      viewport.removeEventListener("scroll", remove);
      layer.remove();
    };
    viewport.addEventListener("scroll", remove, { once: true });
    fade.finished.then(remove, remove);
  }
  for (const [index, row] of current.entries()) {
    if (replaced(index)) {
      playMotion(row, "filter-enter", { opacity: [0, 1] }, {
        duration: 110, delay: exited ? 60 : 0, fill: "backwards"
      });
    }
  }
  if (!empty.hidden && previous) {
    playMotion(empty, "filter-empty", { opacity: [0, 1] }, { duration: 150 });
  }
}

export function animateViewChange(from, to, panels) {
  if (!canAnimate(to)) return;
  const indicator = to.parentElement.querySelector(".data-switch-indicator");
  const position = button => `translateX(${button.offsetLeft}px) scaleX(${button.offsetWidth})`;
  const start = indicator.hidden ? position(from) : getComputedStyle(indicator).transform;
  indicator.hidden = false;
  const animation = playMotion(indicator, "view-slide", [
    { transform: start }, { transform: position(to) }
  ], { easing: "ease-in-out", fill: "forwards" });
  const reset = () => {
    if (!indicator.getAnimations().some(current => current !== animation)) {
      indicator.hidden = true;
      animation.cancel();
    }
  };
  animation.finished.then(reset, reset);
  for (const panel of panels) {
    playMotion(panel, "view-fade", { opacity: [1, .5, 1], offset: [0, .3, 1] }, { duration: 150 });
  }
}

export function animateRefresh(button, scan) {
  playMotion(button.querySelector("svg"), "refresh-turn", {
    transform: ["rotate(0deg)", "rotate(360deg)"]
  }, { duration: 480, easing: "ease-in-out" });
  playMotion(scan, "refresh-scan", {
    transform: ["translateX(-100%)", "translateX(100%)"],
    opacity: [0, .24, 0]
  }, { duration: 550, easing: "ease-in-out" });
}
