import { playMotion } from "./popup-motion.js";
import { sameOperationValue } from "../shared/operation-data.js";

export function showTransferError(control, error) {
  if (error?.name === "AbortError") return;
  playMotion(control, "transfer-error", {
    transform: ["translateX(0)", "translateX(-2px)", "translateX(2px)", "translateX(-1px)", "translateX(0)"]
  }, { duration: 150, easing: "ease-in-out" });
}

export function showImportFeedback(control, result) {
  if (!control || !result) return;
  if (result.failed.length) {
    showTransferError(control);
    return;
  }
  // Reapplying an unchanged quick entry can still produce an applied job item.
  if (!result.success.some(({ item }) => !sameOperationValue(item.kind, item.before, item.after))) return;
  const timing = { duration: 580, easing: "linear" };
  const offset = [0, 0.15, 0.85, 1];
  playMotion(control.querySelector(".transfer-upload"), "transfer-upload", { opacity: [1, 0, 0, 1], offset }, timing);
  playMotion(control.querySelector(".transfer-check"), "transfer-check", { opacity: [0, 1, 1, 0], offset }, timing);
}
