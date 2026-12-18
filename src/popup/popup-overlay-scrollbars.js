const MIN_THUMB_SIZE = 24;

export function initializeOverlayScrollbars() {
  const refreshByTarget = new Map();
  for (const target of document.querySelectorAll("[data-overlay-scrollbar]")) {
    refreshByTarget.set(target, setupScrollbars(target));
  }
  return (target) => refreshByTarget.get(target)?.();
}

function setupScrollbars(target) {
  const tracks = Array.from(target.dataset.overlayScrollbar, axis => createTrack(target, axis));
  target.classList.add("has-overlay-scrollbar");
  let frame = 0;

  function update() {
    frame = 0;
    for (const axis of tracks) {
      axis.track.hidden = axis.getRange() <= 0;
    }
    for (const axis of tracks) {
      const crossAxisVisible = tracks.some(other => other !== axis && !other.track.hidden);
      axis.track.classList.toggle("has-cross-scrollbar", crossAxisVisible);
    }
    for (const axis of tracks) {
      if (!axis.track.hidden) axis.updateThumb();
    }
  }

  function scheduleUpdate() {
    if (!frame) frame = requestAnimationFrame(update);
  }

  const resizeObserver = new ResizeObserver(scheduleUpdate);
  resizeObserver.observe(target);
  for (const child of target.children) resizeObserver.observe(child);
  const autoHide = target.classList.contains("table-wrap");
  let hideTimer;
  target.addEventListener("scroll", () => {
    scheduleUpdate();
    if (!autoHide) return;
    target.classList.add("is-scrolling");
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => target.classList.remove("is-scrolling"), 650);
  }, { passive: true });
  target.addEventListener("input", scheduleUpdate);
  scheduleUpdate();
  return scheduleUpdate;
}

function createTrack(target, axis) {
  const vertical = axis === "y";
  const clientSize = vertical ? "clientHeight" : "clientWidth";
  const scrollSize = vertical ? "scrollHeight" : "scrollWidth";
  const scrollPosition = vertical ? "scrollTop" : "scrollLeft";
  const pointerPosition = vertical ? "clientY" : "clientX";
  const track = document.createElement("div");
  track.className = `overlay-scrollbar overlay-scrollbar-${axis}`;
  track.hidden = true;
  track.setAttribute("aria-hidden", "true");
  const thumb = document.createElement("div");
  thumb.className = "overlay-scrollbar-thumb";
  track.append(thumb);
  target.after(track);

  const getRange = () => target[scrollSize] - target[clientSize];
  let travel = 0;
  let drag = null;

  function updateThumb() {
    const length = track[clientSize];
    const size = Math.min(length, Math.max(MIN_THUMB_SIZE, length * target[clientSize] / target[scrollSize]));
    travel = length - size;
    const offset = travel * target[scrollPosition] / getRange();
    track.style.setProperty("--scrollbar-thumb-size", `${size}px`);
    track.style.setProperty("--scrollbar-thumb-offset", `${offset}px`);
  }

  thumb.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !event.isPrimary || travel === 0) return;
    event.preventDefault();
    thumb.setPointerCapture(event.pointerId);
    drag = { pointerId: event.pointerId, pointer: event[pointerPosition], scroll: target[scrollPosition] };
    track.classList.add("is-dragging");
  });
  thumb.addEventListener("pointermove", (event) => {
    if (drag?.pointerId !== event.pointerId || travel === 0) return;
    const delta = event[pointerPosition] - drag.pointer;
    target[scrollPosition] = drag.scroll + delta * getRange() / travel;
  });
  thumb.addEventListener("lostpointercapture", () => {
    drag = null;
    track.classList.remove("is-dragging");
  });

  thumb.addEventListener("wheel", (event) => {
    if (event.ctrlKey) return;
    const horizontal = event.shiftKey && !event.deltaX;
    const unitX = event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? target.clientWidth : 1;
    const unitY = event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? target.clientHeight : 1;
    const lineScale = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
    const { scrollLeft, scrollTop } = target;
    target.scrollBy({
      left: (horizontal ? event.deltaY : event.deltaX) * unitX * lineScale,
      top: (horizontal ? 0 : event.deltaY) * unitY * lineScale
    });
    if (scrollLeft !== target.scrollLeft || scrollTop !== target.scrollTop) event.preventDefault();
  }, { passive: false });

  return { track, getRange, updateThumb };
}
