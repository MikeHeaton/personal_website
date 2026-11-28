const TIME_ZONE = "America/Los_Angeles";
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const REQUEST_TIMEOUT_MS = 5000;
const MAX_RESPONSE_BYTES = 128 * 1024;
const MAX_RECORDS = 500;
export const GRATITUDE_WINDOW_DAYS = 30;
export const GRATITUDE_HALF_LIFE_DAYS = 7;
const GRATITUDE_ROTATION_MS = 2 * 60 * 1000;

function dateParts(value) {
  return Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(value).map(({ type, value: part }) => [type, part]),
  );
}

export function gratitudeLocalDate(now = Date.now()) {
  const parts = dateParts(new Date(now));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function shiftDate(dateKey, days) {
  const date = new Date(`${dateKey}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function validDate(value) {
  if (!DATE_PATTERN.test(value || "")) return false;
  const parsed = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

export function validateGratitudeRecord(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  if (Object.keys(input).sort().join(",") !== "author,date,quote") return null;
  if (!validDate(input.date) || typeof input.quote !== "string" || typeof input.author !== "string") return null;
  const quote = input.quote.trim();
  const author = input.author.trim();
  if (!quote || quote.length > 240 || !author || author.length > 80) return null;
  return { quote, author, date: input.date };
}

export function gratitudeWindow(now = Date.now()) {
  const endDate = gratitudeLocalDate(now);
  return { startDate: shiftDate(endDate, -(GRATITUDE_WINDOW_DAYS - 1)), endDate };
}

export function gratitudeWeight(record, endDate) {
  const end = Date.parse(`${endDate}T12:00:00Z`);
  const date = Date.parse(`${record?.date}T12:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(date) || date > end) return 0;
  const ageDays = (end - date) / 86400000;
  return Math.pow(2, -ageDays / GRATITUDE_HALF_LIFE_DAYS);
}

export function filterRecentGratitudes(records, now = Date.now()) {
  const { startDate, endDate } = gratitudeWindow(now);
  const recent = (Array.isArray(records) ? records : [])
    .map(validateGratitudeRecord)
    .filter((record) => record && record.date >= startDate && record.date <= endDate);
  return [...new Map(recent.map((record) => [
    `${record.date}\u0000${record.author}\u0000${record.quote}`,
    record,
  ])).values()];
}

function weightedIndex(records, endDate, random) {
  const weights = records.map((record) => gratitudeWeight(record, endDate));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (!(total > 0)) return 0;
  let target = Math.min(0.9999999999999999, Math.max(0, Number(random()) || 0)) * total;
  for (let index = 0; index < weights.length; index += 1) {
    target -= weights[index];
    if (target < 0) return index;
  }
  return records.length - 1;
}

export function selectGratitudes(records, now = Date.now(), random = Math.random) {
  const recent = filterRecentGratitudes(records, now);
  const { endDate } = gratitudeWindow(now);
  const available = [...recent];
  const selected = [];
  while (available.length && selected.length < 2) {
    const index = weightedIndex(available, endDate, random);
    selected.push(available[index]);
    available.splice(index, 1);
  }
  return selected;
}

export function gratitudeRandom(now = Date.now()) {
  let state = Math.floor(now / GRATITUDE_ROTATION_MS) >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ value >>> 15, value | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}

export async function loadGratitudeSnapshot(store, now = Date.now(), random = gratitudeRandom(now)) {
  const window = gratitudeWindow(now);
  try {
    const records = await store?.readWindow(window);
    return { ...window, records: selectGratitudes(records, now, random) };
  } catch {
    return { ...window, records: [] };
  }
}

function storageScore(date) {
  return Math.floor(Date.parse(`${date}T12:00:00Z`) / 1000);
}

async function command(url, token, fetchImpl, parts) {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(parts),
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body = await response.text();
  if (body.length > MAX_RESPONSE_BYTES) throw new Error("Gratitude storage response too large");
  if (!response.ok) throw new Error(`Gratitude storage request failed (${response.status})`);
  let payload;
  try { payload = JSON.parse(body); } catch { throw new Error("Gratitude storage returned invalid JSON"); }
  if (payload.error) throw new Error("Gratitude storage command failed");
  return payload.result;
}

export function createGratitudeStore(env = process.env, fetchImpl = globalThis.fetch) {
  const rawUrl = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  let url;
  try { url = new URL(rawUrl); } catch { return null; }
  if (url.protocol !== "https:" || !token || typeof fetchImpl !== "function") return null;
  const endpoint = url.toString().replace(/\/$/, "");
  const key = "display:gratitudes";
  return {
    provider: "upstash-redis-rest",
    async readWindow({ startDate, endDate }) {
      const result = await command(endpoint, token, fetchImpl, [
        "ZREVRANGEBYSCORE", key, storageScore(endDate), storageScore(startDate), "LIMIT", 0, MAX_RECORDS,
      ]);
      if (!Array.isArray(result)) throw new Error("Gratitude storage returned an invalid result");
      return result.map((value) => {
        try { return JSON.parse(value); } catch { return null; }
      }).filter(Boolean);
    },
    async write(record) {
      const normalized = validateGratitudeRecord(record);
      if (!normalized) throw new Error("Invalid gratitude record");
      await command(endpoint, token, fetchImpl, ["ZADD", key, storageScore(normalized.date), JSON.stringify(normalized)]);
      return normalized;
    },
  };
}
