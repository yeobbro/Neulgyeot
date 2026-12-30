import { test } from "node:test";
import assert from "node:assert/strict";
import {
  activeSkinChecks, buildSkinChecks, canRecordStage, SKIN_ENTRY_ERROR_TEXT, skinChecksSummary, skinReentryText, validateSkinEntry, withEnteredSkinChecks
} from "../lib/hospital/skin-check-entry";
import { correctEvent, createCareEvent } from "../lib/care/tagging";
import type { CareEvent, Resident, Staff } from "../lib/care/types";
import { skinPriorityBoard } from "../lib/hospital/skin-priority";
import { hospitalReducer, initialState } from "../lib/state/hospital-store";
import { auditEntry } from "../lib/care/tagging";
import { PATIENTS } from "../lib/demo/hospital-data";
import { CARE_DEMO_NOW, CARE_PLAN, CARE_RESIDENTS, CARE_STAFF, SEED_CARE_EVENTS } from "../lib/demo/care-data";

const NOW = "2026-11-03T14:00:00+09:00";
const nurse = CARE_STAFF.find((s) => s.id === "ST-N01")!;   // 간호사, 2W·3W
const carer = CARE_STAFF.find((s) => s.id === "ST-C01")!;   // 요양보호사, 3W
const residentIn = (ward: string, skip: string[] = []): Resident => CARE_RESIDENTS.find((r) => r.ward === ward && !skip.includes(r.id))!;

let n = 0;
function skinEvent(staff: Staff, resident: Resident, existing: CareEvent[] = []): CareEvent {
  n += 1;
  const r = createCareEvent(existing, { staff, resident, careType: "skin_check", source: "qr", clientEventId: `t-${n}`, serverNow: NOW, newId: () => `CE-T${n}` });
  assert.ok(r.ok);
  return r.value;
}

test("변화 없음: 단계 0, 부위 없는 기록 한 건이 케어 기록에 묶인다", () => {
  const res = residentIn("3W");
  const e = skinEvent(carer, res);
  const r = buildSkinChecks({ result: "none", findings: [] }, e, carer);
  assert.ok(r.ok);
  assert.deepEqual(r.value, [{ id: `${e.care_event_id}-S1`, at: "2026-11-03T14:00", site: null, stage: 0, recordedBy: carer.name, careEventId: e.care_event_id }]);
  assert.equal(skinChecksSummary(r.value), "변화 없음");
});

test("단계는 간호사만 기록한다 — 다른 직종은 미분류로만 남긴다", () => {
  assert.equal(canRecordStage("간호사"), true);
  assert.equal(canRecordStage("요양보호사"), false);
  assert.equal(canRecordStage("간호조무사"), false);
  assert.equal(validateSkinEntry({ result: "finding", findings: [{ site: "천골부", stage: 2 }] }, "요양보호사"), "SKIN_STAGE_ROLE");
  assert.equal(validateSkinEntry({ result: "finding", findings: [{ site: "천골부", stage: "미분류" }] }, "요양보호사"), null);
  const res = residentIn("3W");
  const r = buildSkinChecks({ result: "finding", findings: [{ site: "천골부", stage: 2 }, { site: "좌측 발뒤꿈치", stage: "미분류" }] }, skinEvent(nurse, res), nurse);
  assert.ok(r.ok);
  assert.equal(skinChecksSummary(r.value), "천골부 2단계, 좌측 발뒤꿈치 미분류");
});

test("입력 검증: 부위 없음, 목록 밖 부위, 중복, 단계 0, 7곳 이상, 변화 없음에 부위", () => {
  const v = (findings: { site: string; stage: 0 | 1 | 2 | 3 | 4 | "미분류" }[], result: "none" | "finding" = "finding") => validateSkinEntry({ result, findings }, "간호사");
  assert.equal(v([]), "SKIN_FINDING_REQUIRED");
  assert.equal(v([{ site: "왼쪽 어딘가", stage: 1 }]), "SKIN_SITE_INVALID");
  assert.equal(v([{ site: "천골부", stage: 1 }, { site: "천골부", stage: 2 }]), "SKIN_SITE_DUPLICATE");
  assert.equal(v([{ site: "천골부", stage: 0 }]), "SKIN_STAGE_INVALID");
  assert.equal(v(["천골부", "꼬리뼈", "뒤통수", "어깨뼈", "팔꿈치", "기타", "좌측 복사뼈"].map((site) => ({ site, stage: 1 as const }))), "SKIN_TOO_MANY");
  assert.equal(v([{ site: "천골부", stage: 1 }], "none"), "SKIN_NONE_WITH_FINDINGS");
});

test("피부 확인이 아닌 케어 기록에는 피부 상태를 묶지 않는다", () => {
  const res = residentIn("3W");
  const r = createCareEvent([], { staff: carer, resident: res, careType: "hygiene", source: "qr", clientEventId: "t-hyg", serverNow: NOW, newId: () => "CE-HYG" });
  assert.ok(r.ok);
  const b = buildSkinChecks({ result: "none", findings: [] }, r.value, carer);
  assert.deepEqual(b, { ok: false, error: "SKIN_NOT_SKIN_EVENT" });
});

test("케어 기록을 수정하면(원본 무효) 묶인 피부 상태는 세지 않는다", () => {
  const res = residentIn("3W");
  const e = skinEvent(nurse, res);
  const b = buildSkinChecks({ result: "finding", findings: [{ site: "꼬리뼈", stage: 1 }] }, e, nurse);
  assert.ok(b.ok);
  assert.equal(activeSkinChecks(b.value, [e]).length, 1);
  const c = correctEvent([e], e.care_event_id, nurse, res, { careType: "other" }, "항목 잘못 선택", NOW, () => "CE-CORR");
  assert.ok(c.ok);
  assert.equal(activeSkinChecks(b.value, [c.value.voided, c.value.replacement]).length, 0);
  assert.equal(activeSkinChecks(b.value, []).length, 0);
});

test("수정으로 빠진 피부 상태는 새로 입력할 때까지 안내 대상으로 남는다", () => {
  const res = residentIn("3W");
  let s = initialState(PATIENTS);
  const audit = () => auditEntry(1, NOW, nurse.id, "care_event.correct", res.id, null);
  const enter = (site: string, stage: 1 | 2) => {
    const other = CARE_STAFF.find((x) => x.role === "간호사" && x.id !== nurse.id && x.active && x.wards.includes("3W")) ?? carer;
    const by = s.careEvents.some((e) => e.resident_id === res.id && e.care_type === "skin_check" && e.confirmation_status !== "voided" && e.staff_id === nurse.id && e.performed_at === NOW) ? other : nurse;
    const e = skinEvent(by, res, s.careEvents); // also proves the duplicate guard allows re-entry right after a correction
    const b = buildSkinChecks({ result: "finding", findings: [{ site, stage: by.role === "간호사" ? stage : "미분류" }] }, e, by);
    assert.ok(b.ok);
    s = hospitalReducer(s, { type: "careCommit", upsert: [e], audit: audit(), skin: { patientId: res.id, checks: b.value } });
    return { id: e.care_event_id, checks: b.value };
  };
  const correct = (id: string) => {
    const c = correctEvent(s.careEvents, id, nurse, res, { careType: "other" }, "항목 잘못 선택", NOW, () => `CE-CORR-${id}`);
    assert.ok(c.ok);
    s = hospitalReducer(s, { type: "careCommit", upsert: [c.value.voided, c.value.replacement], audit: audit() });
  };
  const waiting = () => s.skinReentry[res.id] ?? [];

  const a = enter("천골부", 2);
  const b = enter("우측 발뒤꿈치", 1);
  assert.deepEqual(waiting(), []);
  correct(a.id); // a later check of another site already exists: the dropped one must still be announced
  assert.deepEqual(waiting(), a.checks);
  assert.deepEqual(activeSkinChecks(s.skinEntries[res.id], s.careEvents), b.checks);
  correct(b.id);
  assert.deepEqual(waiting(), [...a.checks, ...b.checks]);

  // other care records and rejected attempts leave the notice alone
  const before = s.skinReentry;
  s = hospitalReducer(s, { type: "careCommit", upsert: [], audit: audit() });
  const hyg = createCareEvent(s.careEvents, { staff: nurse, resident: res, careType: "hygiene", source: "qr", clientEventId: "t-hyg2", serverNow: NOW, newId: () => "CE-HYG2" });
  assert.ok(hyg.ok);
  s = hospitalReducer(s, { type: "careCommit", upsert: [hyg.value], audit: audit() });
  assert.equal(s.skinReentry, before);

  const c = enter("천골부", 2);
  assert.deepEqual(waiting(), []);
  assert.deepEqual(activeSkinChecks(s.skinEntries[res.id], s.careEvents), c.checks);
  correct(c.id);
  assert.deepEqual(waiting(), c.checks);
});

test("재입력 안내는 빠진 내용을 그대로 적고, 단계는 간호사에게 맡긴다", () => {
  const dropped = [{ id: "X-S1", at: "2026-11-03T14:00", site: "천골부", stage: 2 as const, recordedBy: nurse.name, careEventId: "X" }];
  assert.match(skinReentryText(dropped, "간호사"), /천골부 2단계/);
  assert.match(skinReentryText(dropped, "간호사"), /다시 입력/);
  assert.doesNotMatch(skinReentryText(dropped, "간호사"), /간호사에게/);
  assert.match(skinReentryText(dropped, "요양보호사"), /간호사에게/);
  for (const role of ["간호사", "요양보호사"] as const) assert.doesNotMatch(skinReentryText(dropped, role), /욕창|위험|확률|예측|진단|누락/);
});

test("입력한 피부 변화가 병동 표 점수와 마지막 피부 확인에 반영된다", () => {
  const ctx = (events: CareEvent[]) => ({ events, plan: CARE_PLAN, now: CARE_DEMO_NOW });
  const before = skinPriorityBoard(PATIENTS, ctx(SEED_CARE_EVENTS));
  // a scored resident on the nurse's wards with no finding on file
  const target = before.find((r) => r.status === "scored" && !r.reasons.some((x) => x.key === "prior_skin") && nurse.wards.includes(PATIENTS.find((p) => p.id === r.patientId)!.ward))!;
  const res = CARE_RESIDENTS.find((r) => r.id === target.patientId)!;
  const r0 = createCareEvent(SEED_CARE_EVENTS, { staff: nurse, resident: res, careType: "skin_check", source: "qr", clientEventId: "t-board", serverNow: CARE_DEMO_NOW, newId: () => "CE-BOARD" });
  assert.ok(r0.ok);
  const b = buildSkinChecks({ result: "finding", findings: [{ site: "우측 발뒤꿈치", stage: 1 }] }, r0.value, nurse);
  assert.ok(b.ok);
  const events = [...SEED_CARE_EVENTS, r0.value];
  const patients = withEnteredSkinChecks(PATIENTS, { [res.id]: b.value }, events);
  const after = skinPriorityBoard(patients, ctx(events)).find((r) => r.patientId === res.id)!;
  const prior = after.reasons.find((x) => x.key === "prior_skin");
  assert.ok(prior);
  assert.match(prior.text, /우측 발뒤꿈치 1단계/);
  assert.equal(after.lastSkinCheckAt, CARE_DEMO_NOW.slice(0, 16));
  assert.equal(after.reasons.some((x) => x.key === "skin_stale"), false);
  assert.ok(after.score >= target.score + 3 - 1); // +3 finding; a stale-check point (if any) is cleared
  // other patients are untouched (same object)
  assert.equal(patients.find((p) => p.id !== res.id), PATIENTS.find((p) => p.id !== res.id));
});

test("저장소: careCommit이 피부 상태를 환자별로 쌓고, 피부 상태 없는 기록은 건드리지 않는다", () => {
  const res = residentIn("3W");
  const e = skinEvent(carer, res);
  const b = buildSkinChecks({ result: "finding", findings: [{ site: "천골부", stage: "미분류" }] }, e, carer);
  assert.ok(b.ok);
  const s0 = initialState(PATIENTS);
  const s1 = hospitalReducer(s0, { type: "careCommit", upsert: [e], audit: auditEntry(1, NOW, carer.id, "care_event.create", res.id, e.care_event_id), skin: { patientId: res.id, checks: b.value } });
  assert.deepEqual(s1.skinEntries[res.id], b.value);
  const s2 = hospitalReducer(s1, { type: "careCommit", upsert: [], audit: auditEntry(2, NOW, carer.id, "care_event.reject", res.id, null) });
  assert.equal(s2.skinEntries, s1.skinEntries);
});

test("안내 문구에 질병명·확률 표현을 쓰지 않는다", () => {
  for (const t of Object.values(SKIN_ENTRY_ERROR_TEXT)) assert.doesNotMatch(t, /욕창|위험|확률|예측|진단/);
});
