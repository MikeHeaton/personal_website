import test from "node:test";
import assert from "node:assert/strict";
import { passwordHash } from "../lib/display-auth.mjs";
import {
  createGratitudeStore,
  filterRecentGratitudes,
  gratitudeRandom,
  gratitudeWeight,
  gratitudeWindow,
  selectGratitudes,
  validateGratitudeRecord,
} from "../lib/display-gratitudes.mjs";
import { displayMode, nextDisplayRefresh } from "../lib/display/notice-board.mjs";
import { gratitudePanel, renderScene } from "../lib/display/scene.mjs";
import { createHandler } from "../pages/api/display/gratitudes.js";

process.env.DISPLAY_PASSWORD_HASH = passwordHash("test-password");
process.env.DISPLAY_SESSION_SECRET = "a".repeat(48);

const record = (date, quote = `Grateful on ${date}`, author = "Mike") => ({ date, quote, author });

function apiResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
  };
}

test("rolling gratitude window includes today and the preceding 29 local dates", () => {
  const now = Date.parse("2026-11-28T20:00:00Z");
  assert.deepEqual(gratitudeWindow(now), { startDate: "2026-10-30", endDate: "2026-11-28" });
  assert.deepEqual(
    filterRecentGratitudes([
      record("2026-10-29"),
      record("2026-10-30"),
      record("2026-11-28"),
      record("2026-11-29"),
      { date: "2026-11-20", quote: "", author: "Mike" },
    ], now).map(({ date }) => date),
    ["2026-10-30", "2026-11-28"],
  );
});

test("gratitude weights decay exponentially with a seven-day half-life", () => {
  assert.equal(gratitudeWeight(record("2026-11-28"), "2026-11-28"), 1);
  assert.equal(gratitudeWeight(record("2026-11-21"), "2026-11-28"), 0.5);
  assert.equal(gratitudeWeight(record("2026-11-14"), "2026-11-28"), 0.25);
});

test("weighted gratitude selection returns at most two distinct records without replacement", () => {
  const now = Date.parse("2026-11-28T20:00:00Z");
  const records = [record("2026-11-28", "Newest"), record("2026-11-27", "Middle"), record("2026-11-26", "Oldest"), record("2026-11-28", "Newest")];
  const randomValues = [0, 0.999999];
  const selected = selectGratitudes(records, now, () => randomValues.shift());
  assert.equal(selected.length, 2);
  assert.equal(new Set(selected.map(({ quote }) => quote)).size, 2);
  assert.equal(selected[0].quote, "Newest");
  assert.equal(selectGratitudes([], now).length, 0);
  assert.equal(selectGratitudes([records[0]], now).length, 1);
});

test("notice board keeps its minute switch and gratitude panel renders quote author and date", () => {
  const boundary = Date.parse("2026-09-15T22:01:00Z");
  assert.equal(displayMode(boundary - 1), "forecast");
  assert.equal(displayMode(boundary), "gratitudes");
  assert.equal(nextDisplayRefresh(boundary - 1), boundary);
  const firstSequence = gratitudeRandom(boundary);
  const sameCycleSequence = gratitudeRandom(boundary + 30 * 1000);
  assert.deepEqual([firstSequence(), firstSequence()], [sameCycleSequence(), sameCycleSequence()]);
  const svg = gratitudePanel({ records: [
    { date: "2026-11-28", quote: "A quiet & lovely morning", author: "Deniz <3" },
    { date: "2026-11-21", quote: "Dinner together", author: "Mike" },
  ] });
  assert.match(svg, /id="gratitudes"/);
  assert.equal((svg.match(/class="gratitude-card"/g) || []).length, 2);
  assert.match(svg, /A quiet &amp; lovely morning/);
  assert.match(svg, /<text x="287" y="1123"[^>]*>“A quiet &amp; lovely morning”<\/text>/);
  assert.match(svg, /Deniz &lt;3 · Nov 28/);
  assert.match(svg, /Mike · Nov 21/);
  assert.match(gratitudePanel({ records: [] }), /No gratitudes recorded in the last 30 days/);
  assert.equal((gratitudePanel({ records: [record("2026-11-28")] }).match(/class="gratitude-card"/g) || []).length, 1);
  const scene = renderScene({ serverTime: boundary, weather: null, calendar: null, gratitudes: { records: [record("2026-11-28")] } });
  assert.match(scene, /id="gratitudes"/);
  assert.match(scene, /id="calendar"/);
  assert.match(scene, /id="habits"/);
  assert.match(scene, /SAN FRANCISCO/);
  assert.doesNotMatch(scene, /todos-panel|id="forecast"/);
  assert.doesNotMatch(renderScene({ serverTime: boundary - 60000, weather: null, calendar: null, gratitudes: { records: [record("2026-11-28")] } }), /id="gratitudes"|todos-panel/);
});

test("gratitude API validates exact records and requires display write authentication", async () => {
  assert.deepEqual(validateGratitudeRecord({ quote: "  Thankful  ", author: " Mike ", date: "2026-11-28" }), {
    quote: "Thankful", author: "Mike", date: "2026-11-28",
  });
  assert.equal(validateGratitudeRecord({ quote: "Thankful", author: "Mike", date: "2026-02-30" }), null);
  assert.equal(validateGratitudeRecord({ quote: "Thankful", author: "", date: "2026-11-28" }), null);
  assert.equal(validateGratitudeRecord({ quote: "Thankful", author: "Mike", date: "2026-11-28", extra: true }), null);

  const writes = [];
  const handler = createHandler(() => ({ write: async (value) => writes.push(value) }));
  const base = { method: "POST", headers: { host: "example.test" }, cookies: {}, body: record("2026-11-28", "Thankful", "Deniz") };
  let res = apiResponse();
  await handler(base, res);
  assert.equal(res.statusCode, 401);
  res = apiResponse();
  await handler({ ...base, headers: { ...base.headers, authorization: `Bearer ${process.env.DISPLAY_SESSION_SECRET}` } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true, quote: "Thankful", author: "Deniz", date: "2026-11-28" });
  assert.deepEqual(writes, [base.body]);
});

test("Upstash gratitude provider uses a scored set and bounded rolling-window query", async () => {
  const calls = [];
  const token = "private-storage-token";
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), options, command: JSON.parse(options.body) });
    const [operation] = JSON.parse(options.body);
    if (operation === "ZADD") return new Response(JSON.stringify({ result: 1 }), { status: 200 });
    if (operation === "ZREVRANGEBYSCORE") return new Response(JSON.stringify({ result: [JSON.stringify(record("2026-11-28", "Stored"))] }), { status: 200 });
    return new Response(JSON.stringify({ error: "unsupported" }), { status: 400 });
  };
  const store = createGratitudeStore({ KV_REST_API_URL: "https://example.upstash.io", KV_REST_API_TOKEN: token }, fetchImpl);
  await store.write(record("2026-11-28", "Stored"));
  const result = await store.readWindow({ startDate: "2026-10-30", endDate: "2026-11-28" });
  assert.equal(result[0].quote, "Stored");
  assert.deepEqual(calls.map(({ command }) => command[0]), ["ZADD", "ZREVRANGEBYSCORE"]);
  assert.deepEqual(calls[1].command.slice(-3), ["LIMIT", 0, 500]);
  assert.ok(calls.every(({ url, options }) => !url.includes(token) && options.headers.Authorization === `Bearer ${token}` && options.cache === "no-store"));
});
