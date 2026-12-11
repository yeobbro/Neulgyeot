import { test } from "node:test";
import assert from "node:assert/strict";
import { recordGapStats, skinEligibility, skinPriorityBoard, skinPriorityFor, SKIN_PRIORITY_VERSION, SKIN_RULES, type SkinContext } from "../lib/hospital/skin-priority";
import type { CareEvent } from "../lib/care/types";
import type { CarePlanItem } from "../lib/care/timeline";
import type { Patient } from "../lib/hospital/types";
import { PATIENTS } from "../lib/demo/hospital-data";
import { CARE_DEMO_NOW, CARE_PLAN, SEED_CARE_EVENTS } from "../lib/demo/care-data";

const NOW = "2026-11-03T14:00:00+09:00";
const DAYS = ["2026-10-28", "2026-10-29", "2026-10-30", "2026-10-31", "2026-11-01", "2026-11-02", "2026-11-03"];
const TIMES = ["06:00", "08:00", "10:00", "12:00", "14:00", "16:00", "18:00", "20:00"];
const plan = (id: string): CarePlanItem[] => [{ resident_id: id, care_type: "repositioning", times: TIMES }];

let n = 0;
function ev(id: string, date: string, hhmm: string, care_type: CareEvent["care_type"] = "repositioning"): CareEvent {
  const at = `${date}T${hhmm}:00+09:00`;
  n += 1;
  return {
    care_event_id: `E${n}`, client_event_id: `c${n}`, resident_id: id, staff_id: "ST-C01", care_type, performed_at: at, recorded_at: at,
    source_device: "qr", confirmation_status: "staff_confirmed", confirmed_at: at, verified_by: null, verified_at: null, notes: null,
    correction_reference: null, created_at: at
  };
}
/** Every due repositioning slot recorded, except the listed "date hh:mm" keys. */
function events(id: string, skip: string[] = []): CareEvent[] {
  const out: CareEvent[] = [];
  for (const d of DAYS) for (const t of TIMES) {
    if (`${d}T${t}:00+09:00` > NOW) continue;
    if (!skip.includes(`${d} ${t}`)) out.push(ev(id, d, t));
  }
  return out;
}
function patient(o: Partial<Patient> = {}): Patient {
  return {
    ...PATIENTS[0], id: "T-1", ward: "3W", status: "재원",
    kAdl: [{ eating: 1, mobility: 2, toileting: 2, assessedAt: "2026-10-01", assessedBy: "t" }],
    vitals: DAYS.map((d, i) => ({ id: `v${i}`, at: `${d}T06:10`, sbp: 120, dbp: 70, pulse: 70, temp: 36.5, spo2: 97, source: "t", recordedBy: "t" })),
    dailyLiving: DAYS.map((date) => ({ date, mealIntakePct: 80, hydrationMl: 1000, sleepHours: 7, activityMinutes: 30, rehabSessions: 1 })),
    skinChecks: [{ id: "s1", at: "2026-11-01T09:00", site: null, stage: 0, recordedBy: "t" }],
    braden: { tool: "Braden Scale", score: 20, assessedAt: "2026-10-01" },
    ...o
  };
}
const ctx = (id: string, skip: string[] = [], extra: CareEvent[] = []): SkinContext => ({ events: [...events(id, skip), ...extra], plan: plan(id), now: NOW });
const keys = (r: { reasons: { key: string }[] }) => r.reasons.map((x) => x.key).sort();

test("eligibility: on leave, independent mobility and missing K-ADL are not listed", () => {
  assert.equal(skinEligibility(patient()).eligible, true);
  assert.equal(skinEligibility(patient({ status: "외출·외박" })).note, "외출·외박 중");
  assert.equal(skinEligibility(patient({ kAdl: [{ eating: 1, mobility: 1, toileting: 1, assessedAt: "2026-10-01", assessedBy: "t" }] })).note, "이동 자립 기록");
  assert.equal(skinEligibility(patient({ kAdl: [] })).eligible, false);
  const r = skinPriorityFor(patient({ status: "외출·외박" }), ctx("T-1"), null);
  assert.equal(r.status, "not_applicable");
  assert.equal(r.score, 0);
});

test("a resident with complete records and no findings scores 0", () => {
  const r = skinPriorityFor(patient(), ctx("T-1"), 0);
  assert.equal(r.status, "scored");
  assert.equal(r.score, 0);
  assert.deepEqual(r.reasons, []);
  assert.equal(r.version, SKIN_PRIORITY_VERSION);
});

test("record gaps: consecutive slots without a record in the last 24 h", () => {
  const c = ctx("T-1", ["2026-11-03 08:00", "2026-11-03 10:00", "2026-11-03 12:00"]);
  const s = recordGapStats("T-1", "repositioning", c);
  assert.equal(s.gaps, 3);
  assert.equal(s.run24, 3);
  const r = skinPriorityFor(patient(), c, null);
  assert.deepEqual(keys(r), ["repos_run"]);
  assert.equal(r.score, SKIN_RULES.reposRunPoints);
  assert.match(r.reasons[0].text, /기록 공백 연속 3회/);
});

test("a single old gap is not a run, and slots that are not due yet are not gaps", () => {
  const c = ctx("T-1", ["2026-10-30 10:00"]);
  const s = recordGapStats("T-1", "repositioning", c);
  assert.equal(s.gaps, 1);
  assert.equal(s.run24, 0);
  assert.equal(s.due, 6 * 8 + 5); // 11/03: 06:00–14:00 have a record; 16:00–20:00 are not due yet at 14:00
  assert.equal(skinPriorityFor(patient(), c, 0).score, 0);
});

test("ward-relative gap: scored only when clearly above the ward's own record-gap rate", () => {
  const skip = DAYS.slice(0, 6).flatMap((d) => [`${d} 06:00`, `${d} 20:00`]); // 12 of 52 due slots ≈ 23 %
  const c = ctx("T-1", skip);
  assert.deepEqual(keys(skinPriorityFor(patient(), c, 0.02)), ["repos_ward"]);
  assert.deepEqual(keys(skinPriorityFor(patient(), c, 0.2)), []);   // whole ward records sparsely → not this person's signal
  assert.deepEqual(keys(skinPriorityFor(patient(), c, null)), []);  // nobody to compare with
});

test("intake and hydration are compared with the person's own baseline", () => {
  const dl = (meal: number[], water: number[]) => DAYS.map((date, i) => ({ date, mealIntakePct: meal[i], hydrationMl: water[i], sleepHours: 7, activityMinutes: 30, rehabSessions: 0 }));
  const low = skinPriorityFor(patient({ dailyLiving: dl([80, 80, 80, 80, 55, 60, 55], [1000, 1000, 1000, 1000, 700, 750, 700]) }), ctx("T-1"), 0);
  assert.deepEqual(keys(low), ["hydration", "intake"]);
  assert.equal(low.reasons.find((x) => x.key === "intake")!.points, 2);
  const mild = skinPriorityFor(patient({ dailyLiving: dl([80, 80, 80, 80, 70, 68, 66], [1000, 1000, 1000, 1000, 950, 950, 950]) }), ctx("T-1"), 0);
  assert.equal(mild.reasons.find((x) => x.key === "intake")!.points, 1);
  // someone who always eats 50 % is not flagged for intake
  assert.equal(skinPriorityFor(patient({ dailyLiving: dl([50, 50, 50, 50, 50, 50, 50], [700, 700, 700, 700, 700, 700, 700]) }), ctx("T-1"), 0).score, 0);
});

test("too few baseline days → 데이터 부족, not a normal result", () => {
  const short = DAYS.slice(4).map((date) => ({ date, mealIntakePct: 40, hydrationMl: 500, sleepHours: 7, activityMinutes: 0, rehabSessions: 0 }));
  const r = skinPriorityFor(patient({ dailyLiving: short, braden: undefined }), ctx("T-1"), 0);
  assert.deepEqual(r.insufficient.sort(), ["Braden 점수", "수분 섭취 기준선", "식사 섭취 기준선"].sort());
  assert.equal(r.score, 0);
});

test("recorded skin finding, K-ADL change, fever, Braden band and stale skin check add points", () => {
  const r = skinPriorityFor(patient({
    skinChecks: [{ id: "s1", at: "2026-10-20T09:00", site: "천골부", stage: 1, recordedBy: "t" }],
    kAdl: [{ eating: 1, mobility: 2, toileting: 2, assessedAt: "2026-09-01", assessedBy: "t" }, { eating: 1, mobility: 3, toileting: 3, assessedAt: "2026-10-25", assessedBy: "t" }],
    vitals: [{ id: "v", at: "2026-11-02T06:10", sbp: 120, dbp: 70, pulse: 80, temp: 38.1, spo2: 96, source: "t", recordedBy: "t" }],
    braden: { tool: "Braden Scale", score: 11, assessedAt: "2026-10-01" }
  }), ctx("T-1"), 0);
  assert.deepEqual(keys(r), ["braden", "fever", "mobility_full", "mobility_worse", "prior_skin", "skin_stale"]);
  assert.equal(r.score, 3 + 2 + 1 + 1 + 2 + 1);
  assert.equal(r.reasons[0].key, "prior_skin"); // highest points first
});

test("a tagged skin check counts as the latest skin check", () => {
  const p = patient({ skinChecks: [{ id: "s1", at: "2026-10-20T09:00", site: null, stage: 0, recordedBy: "t" }] });
  assert.deepEqual(keys(skinPriorityFor(p, ctx("T-1"), 0)), ["skin_stale"]);
  const tagged = skinPriorityFor(p, ctx("T-1", [], [ev("T-1", "2026-11-02", "09:00", "skin_check")]), 0);
  assert.deepEqual(keys(tagged), []);
  assert.equal(tagged.lastSkinCheckAt, "2026-11-02T09:00");
});

test("wording never states a disease, a probability or that care was not given", () => {
  const board = skinPriorityBoard(PATIENTS, { events: SEED_CARE_EVENTS, plan: CARE_PLAN, now: CARE_DEMO_NOW });
  const text = board.flatMap((r) => r.reasons.map((x) => x.text)).join(" ");
  assert.ok(text.length > 0);
  assert.doesNotMatch(text, /욕창|위험|확률|예측|누락|방치|미수행|진단/);
});

test("demo board: ranked inside each ward, not-applicable residents are unranked", () => {
  const board = skinPriorityBoard(PATIENTS, { events: SEED_CARE_EVENTS, plan: CARE_PLAN, now: CARE_DEMO_NOW });
  assert.equal(board.length, PATIENTS.length);
  const row = (id: string) => board.find((r) => r.patientId === id)!;
  assert.equal(row("SYN-P-0004").status, "not_applicable"); // on leave
  assert.equal(row("SYN-P-0003").status, "not_applicable"); // independent mobility
  assert.equal(row("SYN-P-0004").wardRank, null);
  const p9 = row("SYN-P-0009");
  assert.ok(p9.reasons.some((x) => x.key === "prior_skin"));
  assert.equal(p9.wardRank, 1);
  for (const ward of ["2W", "3W", "5W"]) {
    const ranked = board.filter((r) => r.wardRank !== null && PATIENTS.find((p) => p.id === r.patientId)!.ward === ward).sort((a, b) => a.wardRank! - b.wardRank!);
    ranked.forEach((r, i) => { assert.equal(r.wardRank, i + 1); if (i) assert.ok(ranked[i - 1].score >= r.score); });
  }
  // deterministic
  assert.deepEqual(board, skinPriorityBoard(PATIENTS, { events: SEED_CARE_EVENTS, plan: CARE_PLAN, now: CARE_DEMO_NOW }));
});
