export const SWIPE_INTENT_SLOP = 8;
export const SWIPE_COMMIT_RATIO = 0.28;
export const SWIPE_COMMIT_MIN = 64;
export const SWIPE_COMMIT_MAX = 96;

export function getSwipeIntent(dx, dy) {
  const x = Math.abs(dx), y = Math.abs(dy);
  if (x < SWIPE_INTENT_SLOP && y < SWIPE_INTENT_SLOP) return null;
  if (y > x) return 'vertical';
  if (x > y * 1.15) return 'horizontal';
  return null;
}

export function swipeThreshold(width) {
  return Math.min(SWIPE_COMMIT_MAX, Math.max(SWIPE_COMMIT_MIN, width * SWIPE_COMMIT_RATIO));
}

export function limitSwipeOffset(delta, width) {
  const limit = Math.min(132, width * 0.42);
  return Math.sign(delta) * Math.min(Math.abs(delta), limit);
}

export function swipeShouldCommit(offset, width) {
  return Math.abs(offset) >= swipeThreshold(width);
}

export function swipeProgress(offset, fullPreviewAt = SWIPE_COMMIT_MAX) {
  return Math.min(1, Math.abs(offset) / fullPreviewAt);
}
