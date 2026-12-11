"use client";

import { patientConflicts } from "@/lib/hospital/alerts";
import { CONFLICT_RULE_LABEL, type RecordConflict } from "@/lib/hospital/conflicts";
import { Badge, Panel } from "@/components/ui/primitives";
import { useHospital } from "./HospitalContext";

function Side({ side }: { side: RecordConflict["a"] }) {
  return (
    <div className="conflict-side">
      <span className="conflict-label">{side.label}</span>
      <span>{side.text}</span>
      <span className="mono muted">{side.source}</span>
    </div>
  );
}

/**
 * 기록 불일치 후보 — two records shown side by side when a fixed rule finds them disagreeing. No language model takes part;
 * the staff member opens the records and decides which, if either, needs correcting.
 */
export function ConflictPanel() {
  const { patient: p, state, dispatch } = useHospital();
  const { open, checked } = patientConflicts(p, state);
  if (open.length === 0 && checked.length === 0) return null;
  return (
    <Panel
      title={`기록 불일치 후보 (${open.length})`}
      id="p-conflicts"
      actions={<span className="hint">정해진 규칙으로 두 기록을 비교한 결과 · AI가 찾거나 쓴 내용 아님</span>}
    >
      {open.length === 0 ? <p className="muted" style={{ margin: 0 }}>확인하지 않은 후보가 없습니다.</p> : null}
      <ul className="conflict-list">
        {open.map((c) => (
          <li key={c.id} className="conflict">
            <div className="spread">
              <span className="row" style={{ gap: 6 }}>
                <Badge tone="amber">확인 필요</Badge>
                <strong>{c.title}</strong>
              </span>
              <span className="hint">{CONFLICT_RULE_LABEL[c.rule]}</span>
            </div>
            <div className="conflict-sides">
              <Side side={c.a} />
              <span className="conflict-vs" aria-hidden="true">↔</span>
              <Side side={c.b} />
            </div>
            <div className="spread">
              <span className="hint">어느 쪽이 틀렸는지는 판단하지 않습니다. {c.caveat}</span>
              <span className="row" style={{ gap: 6 }}>
                <button type="button" className="btn btn-sm" onClick={() => dispatch({ type: "setView", view: c.target })}>기록 열기</button>
                <button type="button" className="btn btn-sm" onClick={() => dispatch({ type: "reviewConflict", patientId: p.id, conflictId: c.id })}>확인 완료 표시</button>
              </span>
            </div>
          </li>
        ))}
      </ul>
      {checked.length > 0 ? (
        <details className="conflict-done">
          <summary>확인 완료 표시한 후보 {checked.length}건</summary>
          <ul>
            {checked.map((c) => (
              <li key={c.id}>{c.title} <span className="mono muted">{c.a.source} ↔ {c.b.source}</span></li>
            ))}
          </ul>
        </details>
      ) : null}
    </Panel>
  );
}
