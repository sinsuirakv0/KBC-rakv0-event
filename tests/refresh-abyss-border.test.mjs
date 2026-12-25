import { test } from "node:test";
import assert from "node:assert/strict";
import { planRefresh, collectObservations, selectObservations, applyObservations } from "../tools/refresh-abyss-border.mjs";
const now = Date.parse("2026-12-25T03:00:00Z");
const history = () => ({ version: 1, regions: { jp: [], en: [], kr: [], tw: [] } });
const active = { ranking_id: 123, start_date: "20261225", start_time: "1100", end_date: "20261226", end_time: "1100" };
const schedule = ["jp", "en", "kr", "tw"].map(regionCode => ({ regionCode, error: null, events: regionCode === "jp" ? [active] : [] }));
const row = (region = "jp", rankingId = 123, observedAtMs = now) => ({ region, rankingId, observedAtMs, borders: [{ percentile: 10, floor: 28, remainingCharacters: 13 }] });

test("開催中の未記録・期限切れ・新開催だけ取得する", () => {
  const h = history();
  assert.deepEqual(planRefresh(schedule,h,now).targets.map(row=>row.region), ["jp"]);
  applyObservations(h,[row("jp",123,now-3599999)],now);
  assert.equal(planRefresh(schedule,h,now).targets.length,0);
  assert.equal(planRefresh(schedule,h,now+1).targets.length,1);
  const next = structuredClone(schedule);
  next[0].events[0].ranking_id = 124;
  assert.equal(planRefresh(next,h,now).targets[0].rankingId,124);
  const invalid = structuredClone(schedule); invalid[0].error = "network failure";
  assert.deepEqual(planRefresh(invalid,h,now),{targets:[], errors:["jp"]});
});

test("キャッシュが新しければ提供元に接続しない。不足時もGETは1度だけ", async () => {
  const h=history();
  const urls = [];
  const mock = async (url, options) => {
    urls.push(url);
    assert.equal(options.method,"GET");
    return Response.json(url.includes("grand-abyss-events") ? { regions:schedule } : { observations:[row()] });
  };
  const source = "https://example.invalid/authorized-observations";
  const first=await collectObservations(h,source,mock,()=>now);
  assert.equal(urls.length,2);
  assert.deepEqual(first,[row()]);
  assert.equal(applyObservations(h,first,now),true);
  urls.length=0;
  assert.deepEqual(await collectObservations(h,source,mock,()=>now),[]);
  assert.equal(urls.length,1);
});

test("別開催・未来・期間外・より古い結果を除外し、同じ結果を再記録しない", () => {
  const h=history(), targets=planRefresh(schedule,h,now).targets;
  const selected=selectObservations({observations:[row("jp",122),row("jp",123,now+1),row("en"),row()]},targets,h,now);
  assert.deepEqual(selected,[row()]);
  assert.equal(applyObservations(h,selected,now),true);
  assert.equal(applyObservations(h,selected,now),false);
  assert.equal(applyObservations(h,[row("jp",123,now-1000)],now),false);
  assert.equal(h.regions.jp.length,1);
  const invalid=row(); invalid.borders[0].floor=101;
  assert.throws(()=>selectObservations({observations:[invalid]},targets,history(),now));
});
