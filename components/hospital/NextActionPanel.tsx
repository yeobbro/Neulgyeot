"use client";

import { nextActions } from "@/lib/hospital/next-actions";
import type { ReviewNotice } from "@/lib/hospital/alerts";
import { LOCAL_DRAFT_LABEL, type LocalDraftKind } from "@/lib/local-llm/types";
import { Badge, Panel } from "@/components/ui/primitives";
import { useHospital } from "./HospitalContext";

const QUICK: { kind: LocalDraftKind; label: string }[] = [
  { kind: "handover", label: "인수인계 요약" },
  { kind: "discharge_note", label: "퇴원 소견" },
  { kind: "family_message", label: "보호자 메시지" }
];

/**
 * 다음 할 일 + 빠른 작업. The first row is the one step to do next for this patient (fixed work order, not clinical
 * urgency). Quick actions open a fixed set of draft panels — there is no free-form prompt.
 */
export function NextActionPanel({ notices }: { notices: ReviewNotice[] }) {
  const { patient: p, state, dispatch } = useHospital();
  const actions = nextActions(p, state, notices);
  const [first, ...rest] = actions;
  const familyDraftReady = state.reports.some((r) => r.patientId === p.id && r.status === "작성 중" && r.categories.includes("communication"));
  const dischargeReady = p.discharge.plannedDate !== null;

  const quick = (kind: LocalDraftKind) => dispatch({ type: "quickDraft", kind });
  const disabledReason = (kind: LocalDraftKind): string | null =>
    kind === "family_message" && !familyDraftReady ? "작성 중인 보호자 리포트(보호자 소통 항목 포함)가 있을 때 쓸 수 있습니다" : kind === "discharge_note" && !dischargeReady ? "퇴원 예정일이 있을 때 쓸 수 있습니다" : null;

  return (
    <Panel title="다음 할 일" id="p-next" actions={<span className="hint">업무 순서 안내 · 임상적 긴급도 판단 아님</span>}>
      {first ? (
        <div className="next-first">
          <div>
            <div className="row" style={{ gap: 6 }}>
              <Badge tone="blue">{first.kind}</Badge>
              <strong className="next-title">{first.title}</strong>
            </div>
            <p className="next-reason">{first.reason}</p>
          </div>
          <span className="row" style={{ gap: 6 }}>
            {first.draft && !disabledReason(first.draft) ? (
              <button type="button" className="btn btn-sm" onClick={() => quick(first.draft!)}>{LOCAL_DRAFT_LABEL[first.draft]}</button>
            ) : null}
            <button type="button" className="btn btn-primary btn-sm" onClick={() => dispatch({ type: "setView", view: first.target })}>열기 →</button>
          </span>
        </div>
      ) : (
        <p className="muted" style={{ margin: 0 }}>지금 기록상 확인할 일이 없습니다.</p>
      )}
      {rest.length > 0 ? (
        <details className="next-rest">
          <summary>그다음 할 일 {rest.length}건</summary>
          <ol>
            {rest.map((a) => (
              <li key={a.id}>
                <button type="button" className="btn-link" onClick={() => dispatch({ type: "setView", view: a.target })}>{a.title}</button>
                <span className="muted small"> · {a.kind} · {a.reason}</span>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      <hr className="divider" />
      <div className="row" style={{ gap: 6 }}>
        <span className="subhead" style={{ margin: 0 }}>빠른 작업</span>
        {QUICK.map((q) => {
          const why = disabledReason(q.kind);
          return (
            <button key={q.kind} type="button" className="btn btn-sm quick-btn" disabled={why !== null} title={why ?? LOCAL_DRAFT_LABEL[q.kind]} onClick={() => quick(q.kind)}>
              {q.label} 초안
            </button>
          );
        })}
        <button type="button" className="btn btn-sm quick-btn" onClick={() => dispatch({ type: "setView", view: "caretimeline" })}>오늘 케어 타임라인</button>
        <span className="hint">초안은 기록 사실만으로 만들고, 담당자가 확인한 뒤에만 쓰입니다.</span>
      </div>
    </Panel>
  );
}
