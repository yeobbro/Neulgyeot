"use client";

import { COMFORT_ITEMS, advanceCareSummary, comfortProgress } from "@/lib/hospital/comfort-care";
import { formatKst } from "@/lib/demo/clock";
import { Badge, Panel } from "@/components/ui/primitives";
import { useHospital } from "./HospitalContext";

/**
 * 임종기 돌봄 체크리스트 — started and ended by staff only. The system never predicts or suggests end of life.
 */
export function ComfortCarePanel() {
  const { patient: p, state, dispatch } = useHospital();
  const c = state.comfortCare[p.id];
  const prog = comfortProgress(c);
  const adv = advanceCareSummary(p);

  return (
    <Panel
      title="임종기 돌봄"
      id="p-comfort"
      actions={<span className="hint">담당 의료진 판단으로 시작 · 시스템은 임종 시점을 예측하지 않습니다</span>}
    >
      <p className="comfort-adv" data-testid="advance-care">
        {adv.text} {adv.needsLookup ? <Badge tone="outline">조회 전</Badge> : null}
      </p>
      {!c ? (
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn btn-sm" onClick={() => dispatch({ type: "startComfortCare", patientId: p.id })}>임종기 돌봄 체크리스트 시작</button>
          <span className="hint">의료진이 임종 과정에 있다고 판단한 뒤에만 시작합니다. 시작·종료는 감사 기록에 남습니다.</span>
        </div>
      ) : (
        <div data-testid="comfort-checklist">
          <div className="spread" style={{ marginBottom: 6 }}>
            <span className="row" style={{ gap: 6 }}>
              <Badge tone="blue">진행 중 {prog.done}/{prog.total}</Badge>
              <span className="hint">시작 {formatKst(c.startedAt)} · {c.startedBy}</span>
            </span>
            <button type="button" className="btn btn-sm" onClick={() => dispatch({ type: "endComfortCare", patientId: p.id })}>체크리스트 종료</button>
          </div>
          <ul className="comfort-list">
            {COMFORT_ITEMS.map((i) => {
              const on = c.done.includes(i.id);
              return (
                <li key={i.id}>
                  <label>
                    <input type="checkbox" checked={on} onChange={() => dispatch({ type: "toggleComfortItem", patientId: p.id, itemId: i.id })} />
                    <span><b>{i.label}</b><span className="muted small"> — {i.help}</span></span>
                  </label>
                </li>
              );
            })}
          </ul>
          <p className="hint" style={{ margin: "6px 0 0" }}>조율과 기록 확인 항목만 있습니다. 치료·투약·연명의료 중단 결정은 담당 의사와 법정 절차에 따릅니다.</p>
        </div>
      )}
    </Panel>
  );
}
