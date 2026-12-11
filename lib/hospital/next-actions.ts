/**
 * 다음 할 일 (next action) — one ordered work list per patient, built from things the workspace already knows:
 * open review notices, rule-based record-conflict candidates, today's care timeline and family-report status.
 *
 * The order is a fixed WORK order (things blocking someone else first, then record checks, then preparation). It is
 * not a clinical urgency ranking and no model takes part in it.
 */
import { CARE_PLAN } from "../demo/care-data";
import { demoClock } from "../demo/clock";
import { buildDailyTimeline, isFuture } from "../care/timeline";
import type { LocalDraftKind } from "../local-llm/types";
import type { HospitalState, View } from "../state/hospital-store";
import { reviewNotices, type ReviewNotice } from "./alerts";
import { comfortProgress } from "./comfort-care";
import { deteriorationFor, NEWS_BAND_PROMPT } from "./deterioration";
import type { Patient } from "./types";

export type NextActionKind = "활력징후 확인" | "임종기 돌봄" | "지역연계 응답" | "기록 불일치" | "관찰 변화" | "케어 기록" | "투약 기록" | "퇴원 준비" | "보호자 리포트" | "보호자 권한";

export interface NextAction {
  id: string;
  kind: NextActionKind;
  /** Imperative, one line. */
  title: string;
  /** What record this came from. */
  reason: string;
  target: View;
  /** Optional draft that helps with this step. */
  draft?: LocalDraftKind;
}

/** "활력징후 확인" comes first: it is the one item where a person, not a record, is waiting. */
const ORDER: NextActionKind[] = ["활력징후 확인", "임종기 돌봄", "지역연계 응답", "기록 불일치", "관찰 변화", "케어 기록", "투약 기록", "퇴원 준비", "보호자 리포트", "보호자 권한"];

export function nextActions(p: Patient, state: HospitalState, allNotices?: ReviewNotice[]): NextAction[] {
  const clock = demoClock(state.demoShiftMin);
  const notices = (allNotices ?? reviewNotices([p], state)).filter((n) => n.patientId === p.id);
  const out: NextAction[] = [];
  const of = (kind: ReviewNotice["kind"]) => notices.filter((n) => n.kind === kind);

  const det = deteriorationFor(p, clock.now);
  if (det.needsCheck && det.score && !state.checkedVitals.includes(det.score.vitalId))
    out.push({
      id: `${p.id}:vital:${det.score.vitalId}`,
      kind: "활력징후 확인",
      title: det.score.band === "높음 구간" || det.score.band === "중간 구간" ? `환자를 직접 확인하기 — 조기경보 ${det.score.total}점 (${det.score.band})` : "환자를 직접 확인하기 — 활력징후 변화",
      reason: `${det.reasons.filter((r) => !r.startsWith("기록 없음")).join(" · ")} — ${NEWS_BAND_PROMPT[det.score.band]}`,
      target: "summary"
    });

  const comfort = comfortProgress(state.comfortCare[p.id]);
  if (comfort.active && comfort.remaining.length)
    out.push({ id: `${p.id}:comfort`, kind: "임종기 돌봄", title: `임종기 돌봄 체크리스트 ${comfort.remaining.length}건 남음`, reason: `다음: ${comfort.remaining[0]}`, target: "summary" });

  of("지역연계").forEach((n) => out.push({ id: n.id, kind: "지역연계 응답", title: "지자체 응답을 확인하고 보완 제출하기", reason: n.text, target: "discharge" }));

  const conflicts = of("기록 불일치");
  if (conflicts.length)
    out.push({
      id: `${p.id}:conflicts`,
      kind: "기록 불일치",
      title: `서로 다른 기록 ${conflicts.length}건 확인하기`,
      reason: conflicts.map((c) => c.text.replace(" (규칙으로 찾은 후보)", "")).join(" / "),
      target: "summary"
    });

  of("관찰 변화")
    .filter((n) => n.label === "확인 필요")
    .forEach((n) => out.push({ id: n.id, kind: "관찰 변화", title: "관찰 변화 기록 검토하기", reason: n.text, target: "summary" }));

  const slots = buildDailyTimeline(p.id, clock.today, CARE_PLAN, state.careEvents, clock.now).filter((s) => !isFuture(s, clock.now));
  const missing = slots.filter((s) => s.status === "Missing").length;
  const unconfirmed = slots.filter((s) => s.status === "Unconfirmed").length;
  if (missing || unconfirmed)
    out.push({
      id: `${p.id}:care`,
      kind: "케어 기록",
      title: missing ? `오늘 케어 기록 누락 ${missing}건 확인하기` : `확인 대기 중인 케어 기록 ${unconfirmed}건 확인하기`,
      reason: `${clock.hhmm} 기준 오늘 계획 대비 — 누락 ${missing}건, 수행자 확인 대기 ${unconfirmed}건`,
      target: "caretimeline",
      draft: "handover"
    });

  const meds = of("기록 확인");
  if (meds.length) out.push({ id: `${p.id}:med`, kind: "투약 기록", title: `오늘 투약 기록 ${meds.length}건 입력 여부 확인하기`, reason: meds.map((m) => m.text).join(" / "), target: "medication" });

  of("퇴원 준비").forEach((n) => out.push({ id: n.id, kind: "퇴원 준비", title: "퇴원 사회복지 평가 작성·저장하기", reason: n.text, target: "discharge", draft: "discharge_note" }));

  state.reports
    .filter((r) => r.patientId === p.id && (r.status === "작성 중" || r.status === "검토 중" || r.status === "전송 실패"))
    .forEach((r) =>
      out.push({
        id: r.id,
        kind: "보호자 리포트",
        title: r.status === "전송 실패" ? "보호자 리포트 재전송하기" : r.status === "검토 중" ? "보호자 리포트 승인하기" : "보호자 리포트 검토 요청하기",
        reason: `${r.id} · ${r.status} · ${r.period.from} ~ ${r.period.to}`,
        target: "family",
        draft: r.status === "작성 중" ? "family_message" : undefined
      })
    );

  of("보호자 공유").forEach((n) => out.push({ id: n.id, kind: "보호자 권한", title: "보호자 권한 확인하기", reason: n.text, target: "family" }));

  return out.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}
