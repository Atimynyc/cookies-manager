const reducedMotion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
const active = new Set();

reducedMotion?.addEventListener("change", () => {
  if (reducedMotion.matches) {
    for (const animation of active) animation.cancel();
  }
});

export function canAnimate(element) {
  return Boolean(element?.animate && !reducedMotion?.matches && !element.ownerDocument.hidden);
}

export function playMotion(element, id, keyframes, options = {}) {
  if (!canAnimate(element)) return null;
  for (const animation of element.getAnimations()) {
    if (animation.id === id) animation.cancel();
  }
  const animation = element.animate(keyframes, { duration: 160, easing: "ease-out", ...options, id });
  active.add(animation);
  const release = () => active.delete(animation);
  animation.finished.then(release, release);
  return animation;
}

// A hidden popup can stop receiving animation frames. Never block a refresh on it.
export async function waitForExit(animations, timeout) {
  if (!animations.length) return;
  let timer;
  await Promise.race([
    Promise.allSettled(animations.map(animation => animation.finished)),
    new Promise(resolve => { timer = setTimeout(resolve, timeout); })
  ]);
  clearTimeout(timer);
  for (const animation of animations) animation.cancel();
}
