/**
 * 기록 불일치 후보 (record-conflict candidates).
 *
 * RULES ONLY — no language model takes part in finding these. Each rule compares two specific records and reports
 * them side by side when they disagree, so a staff member can open both and decide which one to correct. A rule can
 * be wrong in the other direction (two records that legitimately differ), which is why every item is a "후보"
 * (candidate) with both sources shown, never a statement that one of the records is the error.
 *
 * Nothing here is a clinical judgement, and nothing is changed automatically.
 */
import type { CareEvent } from "../care/types";
import { BAND_TO_RISK } from "../integrations/municipal-referral/defaults";
import { FALL_RISK_LABEL, type SocialWorkAssessment } from "../integrations/municipal-referral/types";
import { latestKAdl, morseBand } from "./derive";
import { K_ADL_LABEL, type KAdlLevel, type Patient } from "./types";

export type ConflictRule = "adl-assessment" | "fall-assessment" | "meal-note-daily" | "med-record-tag" | "discharge-status" | "rehab-count";

export const CONFLICT_RULE_LABEL: Record<ConflictRule, string> = {
  "adl-assessment": "K-ADL: EMR 평가 ↔ 퇴원 평가서",
  "fall-assessment": "낙상 구간: EMR 평가 ↔ 퇴원 평가서",
  "meal-note-daily": "식사량: 기록 문장 ↔ 일상생활 기록",
  "med-record-tag": "투약: EMR 투약 기록 ↔ 현장 복약 보조 태그",
  "discharge-status": "퇴원: 입원 상태 ↔ 퇴원 예정일",
  "rehab-count": "재활: 재활 기록 ↔ 일상생활 기록 횟수"
};

/** Where the staff member goes to look at / correct the records. Matches `View` in the store (kept as a string union here to avoid a cycle). */
export type ConflictTarget = "summary" | "records" | "medication" | "discharge" | "caretimeline";

export interface ConflictSide {
  label: string;
  text: string;
  /** Record id / field the text was read from. */
  source: string;
}

export interface RecordConflict {
  id: string;
  patientId: string;
  rule: ConflictRule;
  title: string;
  a: ConflictSide;
  b: ConflictSide;
  /** Why the two may legitimately differ — shown so the item is not read as an error verdict. */
  caveat: string;
  target: ConflictTarget;
}

export interface ConflictContext {
  /** The discharge assessment only if the social worker has touched it (an untouched prefill cannot disagree with the EMR). */
  assessment?: SocialWorkAssessment;
  careEvents: CareEvent[];
  /** YYYY-MM-DD (demo clock). */
  today: string;
}

/** Percentage points a note's meal figure must differ from the day's record before it is listed. */
export const MEAL_DIFF_MIN = 30;
const MEAL_IN_NOTE = /식사[^.%\d]{0,14}(\d{1,3})\s*%/;

const ADL_ITEMS: { key: "eating" | "mobility" | "toileting"; label: string }[] = [
  { key: "eating", label: "식사" },
  { key: "mobility", label: "이동" },
  { key: "toileting", label: "화장실 사용" }
];

const kstDate = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3_600_000).toISOString().slice(0, 10);

export function recordConflicts(p: Patient, ctx: ConflictContext): RecordConflict[] {
  const out: RecordConflict[] = [];
  const add = (rule: ConflictRule, key: string, c: Omit<RecordConflict, "id" | "patientId" | "rule">) =>
    out.push({ id: `${p.id}:${rule}:${key}`, patientId: p.id, rule, ...c });

  // 1) K-ADL — EMR's latest assessment vs the discharge assessment form
  const k = latestKAdl(p);
  const a = ctx.assessment;
  if (k && a) {
    const diff = ADL_ITEMS.filter((i) => a.kAdl[i.key] !== null && a.kAdl[i.key] !== k[i.key]);
    if (diff.length)
      add("adl-assessment", k.assessedAt, {
        title: `K-ADL ${diff.map((i) => i.label).join("·")} 값이 서로 다릅니다`,
        a: { label: `EMR K-ADL 평가 (${k.assessedAt})`, text: diff.map((i) => `${i.label} ${K_ADL_LABEL[k[i.key]]}`).join(", "), source: `KADL-${p.id}-${k.assessedAt}` },
        b: { label: "퇴원 사회복지 평가서", text: diff.map((i) => `${i.label} ${K_ADL_LABEL[a.kAdl[i.key] as KAdlLevel]}`).join(", "), source: "assessment.kAdl" },
        caveat: "평가서를 EMR 평가 이후의 상태로 고쳐 쓴 것일 수 있습니다. 그렇다면 EMR 재평가 기록이 필요한지 확인해 주세요.",
        target: "discharge"
      });
  }

  // 2) Fall-risk band — Morse score band vs the discharge assessment form
  if (a && a.fallRisk !== null) {
    const band = BAND_TO_RISK[morseBand(p.fallRisk.score)];
    if (a.fallRisk !== band)
      add("fall-assessment", p.fallRisk.assessedAt ?? "none", {
        title: "낙상 위험 구간이 서로 다릅니다",
        a: { label: `EMR ${p.fallRisk.tool} (${p.fallRisk.assessedAt ?? "평가일 없음"})`, text: `기록 점수 ${p.fallRisk.score ?? "없음"} → 도구 구간 ${FALL_RISK_LABEL[band]}`, source: `FALL-${p.id}` },
        b: { label: "퇴원 사회복지 평가서", text: FALL_RISK_LABEL[a.fallRisk], source: "assessment.fallRisk" },
        caveat: "평가서 값은 담당자가 직접 고를 수 있습니다. 도구 점수와 다르게 적은 이유가 있는지 확인해 주세요.",
        target: "discharge"
      });
  }

  // 3) Meal intake — a figure written in a note vs the daily-living record of the same day
  for (const n of p.notes) {
    const m = MEAL_IN_NOTE.exec(n.text);
    if (!m) continue;
    const pct = Number(m[1]);
    const day = p.dailyLiving.find((d) => d.date === n.at.slice(0, 10));
    if (!day || day.mealIntakePct === null || pct > 100) continue;
    if (Math.abs(pct - day.mealIntakePct) >= MEAL_DIFF_MIN)
      add("meal-note-daily", n.id, {
        title: `${day.date} 식사량 기록이 ${Math.abs(pct - day.mealIntakePct)}%p 다릅니다`,
        a: { label: `${n.type} 기록 (${n.at.replace("T", " ")} · ${n.author})`, text: n.text, source: n.id },
        b: { label: `일상생활 기록 (${day.date})`, text: `식사 ${day.mealIntakePct}%`, source: `DL-${p.id}-${day.date}` },
        caveat: "기록 문장은 한 끼, 일상생활 기록은 하루 평균일 수 있습니다.",
        target: "records"
      });
  }

  // 4) Medication — EMR says no administration record today, but a confirmed bedside "복약 보조" tag exists today
  const noRecord = p.medications.filter((m) => m.todayRecord === "기록 없음");
  if (noRecord.length) {
    const tags = ctx.careEvents
      .filter((e) => e.resident_id === p.id && e.care_type === "medication_assist" && kstDate(e.performed_at) === ctx.today)
      .filter((e) => e.confirmation_status === "staff_confirmed" || e.confirmation_status === "independently_verified")
      .sort((x, y) => x.performed_at.localeCompare(y.performed_at));
    if (tags.length)
      add("med-record-tag", ctx.today, {
        title: "오늘 투약 기록은 없는데 복약 보조 태그가 있습니다",
        a: { label: "EMR 투약 기록 (오늘)", text: noRecord.map((m) => `${m.name} ${m.dose} — 기록 없음`).join(", "), source: noRecord.map((m) => `MED-${p.id}-${m.id}`).join(",") },
        b: { label: "현장 케어 기록 (복약 보조 태그)", text: tags.map((e) => `${e.performed_at.slice(11, 16)} 수행 기록`).join(", "), source: tags.map((e) => e.care_event_id).join(",") },
        caveat: "태그는 어떤 약을 도왔는지 담지 않습니다. 필요 시 투여(PRN) 약이어서 기록이 없는 것일 수 있습니다.",
        target: "medication"
      });
  }

  // 5) Discharge — admission status vs planned discharge date
  const d = p.discharge.plannedDate;
  if (p.status === "퇴원 예정" && !d)
    add("discharge-status", "no-date", {
      title: "입원 상태는 '퇴원 예정'인데 퇴원 예정일이 없습니다",
      a: { label: "입원 상태", text: p.status, source: `ADM-${p.id}` },
      b: { label: "퇴원 계획", text: "퇴원 예정일 미정", source: "discharge.plannedDate" },
      caveat: "날짜를 아직 정하지 않은 것일 수 있습니다.",
      target: "discharge"
    });
  else if (d && p.status === "재원")
    add("discharge-status", "status", {
      title: "퇴원 예정일이 있는데 입원 상태는 '재원'입니다",
      a: { label: "입원 상태", text: p.status, source: `ADM-${p.id}` },
      b: { label: "퇴원 계획", text: `퇴원 예정일 ${d}`, source: "discharge.plannedDate" },
      caveat: "상태 변경이 아직 반영되지 않은 것일 수 있습니다.",
      target: "discharge"
    });
  else if (d && d < ctx.today && p.status !== "외출·외박")
    add("discharge-status", "past", {
      title: "퇴원 예정일이 지났는데 재원 중으로 기록되어 있습니다",
      a: { label: "입원 상태", text: p.status, source: `ADM-${p.id}` },
      b: { label: "퇴원 계획", text: `퇴원 예정일 ${d} (오늘 ${ctx.today})`, source: "discharge.plannedDate" },
      caveat: "퇴원이 연기되었다면 예정일을 고쳐 주세요.",
      target: "discharge"
    });

  // 6) Rehab — a rehab note exists for a day whose daily-living record counts 0 sessions
  for (const n of p.notes.filter((x) => x.type === "재활")) {
    const day = p.dailyLiving.find((x) => x.date === n.at.slice(0, 10));
    if (day && day.rehabSessions === 0)
      add("rehab-count", n.id, {
        title: `${day.date} 재활 기록은 있는데 재활 횟수는 0회입니다`,
        a: { label: `재활 기록 (${n.at.replace("T", " ")} · ${n.author})`, text: n.text, source: n.id },
        b: { label: `일상생활 기록 (${day.date})`, text: "재활 0회", source: `DL-${p.id}-${day.date}` },
        caveat: "재활 기록이 상담·평가만 적은 것일 수 있습니다.",
        target: "records"
      });
  }

  return out;
}
