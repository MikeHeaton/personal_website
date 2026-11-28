export const MINUTE = 60000;
export const nextDisplayRefresh = (now = Date.now()) =>
  (Math.floor(now / MINUTE) + 1) * MINUTE;
export const displayMode = (now = Date.now()) =>
  Math.floor(now / MINUTE) % 2 === 0 ? "forecast" : "gratitudes";
