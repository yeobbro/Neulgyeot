/**
 * 피부·체위 확인 순서 (skin-check priority) — rule score v1.
 *
 * What it is: an ordering of which residents' skin and repositioning records staff may want to look at first, built only
 * from facts already on record (care-tag events vs. the care plan, meal / hydration records, K-ADL, vitals, skin checks).
 * What it is NOT: a diagnosis, a probability, or a statement that care was not given. A missing tag means "no record",
 * never "not performed" — so repositioning gaps are compared with the ward's own typical record gap.
 *
 * The weights are PROVISIONAL (not yet reviewed by a wound-care nurse) and versioned so a ranking can be reproduced.
 */
import type { CareEvent, CareType } from "../care/types";
import { buildDailyTimeline, type CarePlanItem } from "../care/timeline";
import type { Patient, SkinCheck } from "./types";

export const SKIN_PRIORITY_VERSION = "s1-2026-12";

export const SKIN_RULES = {
  recentDays: 3,               // "recent" window for intake / hydration / fever
  baselineWindowDays: 14,      // days before the recent window used as the person's own baseline
  baselineMinDays: 4,          // fewer baseline days → that item is "데이터 부족", not scored
  lookbackDays: 7,             // record-gap lookback for repositioning / diaper slots
  reposRunPoints: 2,           // ≥ reposRunMin consecutive planned slots without a record in the last 24 h
  reposRunMin: 2,
  reposWardGapPoints: 2,       // 7-day record-gap rate ≥ ward median + reposWardGapMargin (and ≥ reposWardGapMinSlots slots)
  reposWardGapMargin: 0.15,
  reposWardGapMinSlots: 3,
  intakeDrop1: 10,             // %p below own baseline → 1 point
  intakeDrop2: 20,             // %p below own baseline → 2 points
  hydrationDropRatio: 0.2,     // 20 % below own baseline → 1 point
  diaperGapRate: 0.25,         // planned diaper slots without a record → 1 point
  mobilityFullAssistPoints: 1, // K-ADL mobility 3 (완전 도움)
  mobilityWorsenedPoints: 2,   // K-ADL mobility level higher than the previous assessment
  feverC: 37.8,                // recorded temperature in the recent window → 1 point
  priorSkinPoints: 3,          // any recorded skin finding (stage ≥ 1 or 미분류)
  bradenHigh: 12,              // ≤ 12 → 2 points (instrument band, restated)
  bradenMild: 18,              // 13–18 → 1 point
  skinCheckStaleDays: 7,       // no skin check on record for this many days → 1 point
  wardTopN: 5
} as const;

export type SkinPriorityStatus = "scored" | "not_applicable";

export interface SkinReason {
  key: string;
  points: number;
  text: string;
}

export interface SkinPriority {
  patientId: string;
  version: string;
  status: SkinPriorityStatus;
  /** Why the person is not on the list (only when status = not_applicable). */
  note: string | null;
  score: number;
  reasons: SkinReason[];
  /** Items that could not be evaluated (shown as "데이터 부족", never as "normal"). */
  insufficient: string[];
  lastSkinCheckAt: string | null;
}

export interface SkinPriorityRow extends SkinPriority {
  /** 1-based order inside the ward among scored residents with score > 0; null otherwise. */
  wardRank: number | null;
  flagged: boolean;
}

export interface SkinContext {
  events: CareEvent[];
  plan: CarePlanItem[];
  /** ISO with +09:00 offset. */
  now: string;
}

const DAY = 86_400_000;
const ms = (iso: string) => new Date(iso).getTime();
const dayOf = (iso: string) => iso.slice(0, 10);
const addDays = (date: string, n: number) => new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) + n * DAY).toISOString().slice(0, 10);
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Residents who need help to move (K-ADL mobility 2–3) and are in the building. */
export function skinEligibility(p: Patient): { eligible: boolean; note: string | null } {
  if (p.status === "외출·외박") return { eligible: false, note: "외출·외박 중" };
  const k = p.kAdl[p.kAdl.length - 1];
  if (!k) return { eligible: false, note: "K-ADL 평가 기록 없음" };
  if (k.mobility === 1) return { eligible: false, note: "이동 자립 기록" };
  return { eligible: true, note: null };
}

interface SlotStats { due: number; gaps: number; rate: number | null; run24: number }

/** Planned slots without any matching record ("기록 공백"), over the lookback window and as a run inside the last 24 h. */
export function recordGapStats(patientId: string, careType: CareType, ctx: SkinContext): SlotStats {
  const today = dayOf(ctx.now);
  let due = 0, gaps = 0, run = 0, run24 = 0;
  for (let d = SKIN_RULES.lookbackDays - 1; d >= 0; d -= 1) {
    const date = addDays(today, -d);
    const slots = buildDailyTimeline(patientId, date, ctx.plan, ctx.events, ctx.now)
      .filter((s) => s.care_type === careType && s.planned_at !== null)
      .sort((a, b) => ms(a.planned_at!) - ms(b.planned_at!));
    for (const s of slots) {
      if (!s.event && s.status !== "Missing") continue; // not due yet
      due += 1;
      const gap = s.status === "Missing";
      if (gap) gaps += 1;
      if (ms(ctx.now) - ms(s.planned_at!) <= DAY) {
        run = gap ? run + 1 : 0;
        run24 = Math.max(run24, run);
      }
    }
  }
  return { due, gaps, rate: due ? gaps / due : null, run24 };
}

function lastSkinCheck(p: Patient, events: CareEvent[]): string | null {
  const fromRecord = (p.skinChecks ?? []).map((s) => s.at);
  const fromTags = events.filter((e) => e.resident_id === p.id && e.care_type === "skin_check" && e.confirmation_status !== "voided").map((e) => e.performed_at.slice(0, 16));
  const all = [...fromRecord, ...fromTags].sort();
  return all.length ? all[all.length - 1] : null;
}

const hasFinding = (s: SkinCheck) => s.stage === "미분류" || s.stage >= 1;
const stageLabel = (s: SkinCheck) => (s.stage === "미분류" ? "미분류" : `${s.stage}단계`);
const pct = (x: number) => `${Math.round(x * 100)}%`;
const md = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}`;

/**
 * Score one resident. `wardGapRate` is the median 7-day repositioning record-gap rate of the comparison group
 * (same ward, eligible residents); null when there is nobody to compare with.
 */
export function skinPriorityFor(p: Patient, ctx: SkinContext, wardGapRate: number | null): SkinPriority {
  const base = { patientId: p.id, version: SKIN_PRIORITY_VERSION, lastSkinCheckAt: lastSkinCheck(p, ctx.events) };
  const el = skinEligibility(p);
  if (!el.eligible) return { ...base, status: "not_applicable", note: el.note, score: 0, reasons: [], insufficient: [] };

  const R = SKIN_RULES;
  const today = dayOf(ctx.now);
  const reasons: SkinReason[] = [];
  const insufficient: string[] = [];
  const add = (key: string, points: number, text: string) => reasons.push({ key, points, text });

  // 1. recorded skin finding
  const finding = [...(p.skinChecks ?? [])].reverse().find(hasFinding);
  if (finding) add("prior_skin", R.priorSkinPoints, `피부 변화 기록 있음 (${md(finding.at)} ${finding.site ?? "부위 미기재"} ${stageLabel(finding)})`);

  // 2. repositioning record gaps (records, not performance)
  const repos = recordGapStats(p.id, "repositioning", ctx);
  if (repos.due === 0) insufficient.push("체위변경 계획·기록");
  else {
    if (repos.run24 >= R.reposRunMin) add("repos_run", R.reposRunPoints, `최근 24시간 체위변경 기록 공백 연속 ${repos.run24}회`);
    if (wardGapRate !== null && repos.rate !== null && repos.gaps >= R.reposWardGapMinSlots && repos.rate - wardGapRate >= R.reposWardGapMargin)
      add("repos_ward", R.reposWardGapPoints, `7일 체위변경 기록 공백 ${pct(repos.rate)} (병동 중앙값 ${pct(wardGapRate)})`);
  }

  // 3. intake / hydration vs. own baseline
  const recentFrom = addDays(today, -(R.recentDays - 1));
  const baseFrom = addDays(recentFrom, -R.baselineWindowDays);
  const series = (pick: (d: Patient["dailyLiving"][number]) => number | null) => {
    const recent = p.dailyLiving.filter((d) => d.date >= recentFrom && d.date <= today).map(pick).filter((v): v is number => v !== null);
    const baseline = p.dailyLiving.filter((d) => d.date >= baseFrom && d.date < recentFrom).map(pick).filter((v): v is number => v !== null);
    return { recent, baseline };
  };
  const meal = series((d) => d.mealIntakePct);
  if (meal.recent.length === 0 || meal.baseline.length < R.baselineMinDays) insufficient.push("식사 섭취 기준선");
  else {
    const drop = median(meal.baseline) - mean(meal.recent);
    const pts = drop >= R.intakeDrop2 ? 2 : drop >= R.intakeDrop1 ? 1 : 0;
    if (pts) add("intake", pts, `최근 ${R.recentDays}일 식사 섭취 기록 평균 ${Math.round(mean(meal.recent))}% (평소 ${Math.round(median(meal.baseline))}%)`);
  }
  const water = series((d) => d.hydrationMl);
  if (water.recent.length === 0 || water.baseline.length < R.baselineMinDays) insufficient.push("수분 섭취 기준선");
  else {
    const b = median(water.baseline);
    if (b > 0 && (b - mean(water.recent)) / b >= R.hydrationDropRatio) add("hydration", 1, `최근 수분 섭취 기록 평균 ${Math.round(mean(water.recent))}mL (평소 ${Math.round(b)}mL)`);
  }

  // 4. moisture: planned diaper changes without a record
  const diaper = recordGapStats(p.id, "diaper_change", ctx);
  if (diaper.rate !== null && diaper.rate >= R.diaperGapRate) add("diaper", 1, `7일 기저귀 교체 기록 공백 ${pct(diaper.rate)}`);

  // 5. function
  const k = p.kAdl[p.kAdl.length - 1];
  const prev = p.kAdl.length > 1 ? p.kAdl[p.kAdl.length - 2] : null;
  if (prev && k.mobility > prev.mobility) add("mobility_worse", R.mobilityWorsenedPoints, `K-ADL 이동 ${prev.mobility} → ${k.mobility} (${md(k.assessedAt)} 평가)`);
  if (k.mobility === 3) add("mobility_full", R.mobilityFullAssistPoints, "K-ADL 이동 완전 도움 기록");

  // 6. recorded temperature
  const fever = p.vitals.filter((v) => v.temp !== null && v.temp >= R.feverC && dayOf(v.at) >= recentFrom && dayOf(v.at) <= today);
  if (fever.length) add("fever", 1, `체온 ${fever[fever.length - 1].temp}℃ 기록 (${md(fever[fever.length - 1].at)})`);

  // 7. Braden band as recorded
  const braden = p.braden?.score ?? null;
  if (braden === null) insufficient.push("Braden 점수");
  else if (braden <= R.bradenHigh) add("braden", 2, `Braden ${braden}점 기록`);
  else if (braden <= R.bradenMild) add("braden", 1, `Braden ${braden}점 기록`);

  // 8. skin check freshness
  if (!base.lastSkinCheckAt) add("skin_stale", 1, "피부 확인 기록 없음");
  else {
    const days = Math.floor((ms(`${today}T00:00:00+09:00`) - ms(`${dayOf(base.lastSkinCheckAt)}T00:00:00+09:00`)) / DAY);
    if (days >= R.skinCheckStaleDays) add("skin_stale", 1, `마지막 피부 확인 기록 ${days}일 전`);
  }

  reasons.sort((a, b) => b.points - a.points);
  return { ...base, status: "scored", note: null, score: reasons.reduce((a, r) => a + r.points, 0), reasons, insufficient };
}

/** Ward-relative board: every patient gets a row; scored residents with score > 0 are ranked inside their ward. */
export function skinPriorityBoard(patients: Patient[], ctx: SkinContext): SkinPriorityRow[] {
  const eligible = patients.filter((p) => skinEligibility(p).eligible);
  const rateOf = new Map(eligible.map((p) => [p.id, recordGapStats(p.id, "repositioning", ctx).rate] as const));
  const groupRate = (group: Patient[]) => {
    const rates = group.map((p) => rateOf.get(p.id)).filter((r): r is number => r !== null && r !== undefined);
    return rates.length >= 2 ? median(rates) : null;
  };
  const allRate = groupRate(eligible);
  const rows = patients.map((p) => {
    const wardRate = groupRate(eligible.filter((x) => x.ward === p.ward)) ?? allRate;
    return { p, pr: skinPriorityFor(p, ctx, wardRate) };
  });
  const rank = new Map<string, number>();
  for (const ward of new Set(patients.map((p) => p.ward))) {
    rows
      .filter((r) => r.p.ward === ward && r.pr.status === "scored" && r.pr.score > 0)
      .sort((a, b) => b.pr.score - a.pr.score || a.p.id.localeCompare(b.p.id))
      .forEach((r, i) => rank.set(r.p.id, i + 1));
  }
  return rows.map(({ p, pr }) => {
    const wardRank = rank.get(p.id) ?? null;
    return { ...pr, wardRank, flagged: wardRank !== null && wardRank <= SKIN_RULES.wardTopN };
  });
}
