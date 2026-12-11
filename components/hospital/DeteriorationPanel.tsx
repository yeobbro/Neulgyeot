"use client";

import { demoClock } from "@/lib/demo/clock";
import { formatDateTime } from "@/lib/hospital/derive";
import { BP_DROP_RULES, DETERIORATION_VERSION, NEWS_BAND_PROMPT, deteriorationFor, type NewsBand } from "@/lib/hospital/deterioration";
import { Badge, Panel } from "@/components/ui/primitives";
import { useHospital } from "./HospitalContext";

export const BAND_TONE: Record<NewsBand, "red" | "amber" | "green" | "outline"> = {
  "높음 구간": "red", "중간 구간": "amber", "낮음-중간 구간": "amber", "낮음 구간": "green", "데이터 부족": "outline",
};

/**
 * 악화 조기경보 점수 (NEWS2 방식) — the published chart applied to recorded vital signs, with every item's value and
 * points shown. Not a diagnosis or an emergency determination; it never replaces the hospital's own call procedure.
 */
export function DeteriorationPanel() {
  const { patient: p, state, dispatch } = useHospital();
  const { now } = demoClock(state.demoShiftMin);
  const d = deteriorationFor(p, now);
  const s = d.score;
  const checked = s ? state.checkedVitals.includes(s.vitalId) : false;

  return (
    <Panel title="악화 조기경보 점수" id="deterioration" flush actions={<Badge tone="demo">NEWS2 방식 · {DETERIORATION_VERSION}</Badge>}>
      {!s ? (
        <p className="muted" style={{ padding: "10px 12px" }}>활력징후 기록이 없어 점수를 낼 수 없습니다.</p>
      ) : (
        <div className="news" data-testid="news-panel">
          <div className="news-head">
            <span className={`news-total ${BAND_TONE[s.band]}`} aria-label={`조기경보 점수 ${s.total}점`}>{s.band === "데이터 부족" ? "—" : s.total}</span>
            <div>
              <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                <Badge tone={BAND_TONE[s.band]}>{s.band}</Badge>
                {!s.complete && s.band !== "데이터 부족" ? <Badge tone="outline">부분 점수 · {s.recorded}/7 항목</Badge> : null}
                {d.stale ? <Badge tone="outline">측정 {d.hoursSince}시간 전 · 현재 상태 아님</Badge> : null}
                {d.bpDrop ? <Badge tone="amber">혈압 저하</Badge> : null}
              </div>
              <div className="hint">측정 {formatDateTime(s.at)}{d.change !== null && d.change !== 0 ? ` · 직전 측정보다 ${d.change > 0 ? "+" : ""}${d.change}점` : ""}</div>
            </div>
          </div>
          <p className="news-prompt">{d.stale ? "마지막 측정이 오래되었습니다. 활력징후를 다시 측정해 기록해 주세요." : NEWS_BAND_PROMPT[s.band]}</p>
          <table className="tbl news-items">
            <thead><tr><th>항목</th><th>기록값</th><th className="num">점수</th></tr></thead>
            <tbody>
              {s.items.map((i) => (
                <tr key={i.key} className={i.points ? "scored" : undefined}>
                  <td>{i.label}</td>
                  <td>{i.value ?? <span className="muted">기록 없음</span>}</td>
                  <td className="num">{i.points ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {d.bpDrop ? (
            <p className="news-drop">
              수축기 혈압 <b>{d.bpDrop.latest}mmHg</b> — 본인 평소(직전 {d.bpDrop.baselineReadings}회 중앙값 {d.bpDrop.usual}mmHg)보다 {d.bpDrop.dropMmHg}mmHg({d.bpDrop.dropPct}%) 낮습니다.
              <span className="hint"> 임시 기준: {BP_DROP_RULES.dropMmHg}mmHg 이상이면서 {Math.round(BP_DROP_RULES.dropRatio * 100)}% 이상 낮을 때 표시</span>
            </p>
          ) : null}
          {d.needsCheck ? (
            <div style={{ padding: "0 12px 8px" }}>
              {checked ? <Badge tone="green">환자 직접 확인함</Badge> : (
                <button type="button" className="btn btn-sm" onClick={() => dispatch({ type: "checkVital", patientId: p.id, vitalId: s.vitalId })}>환자 직접 확인함</button>
              )}
            </div>
          ) : null}
        </div>
      )}
      <p className="hint" style={{ padding: "6px 12px 10px" }}>
        기록된 활력징후에 공개된 NEWS2 점수표를 적용한 계산입니다. 진단·예측·응급 판단이 아니며 병원의 응급 호출 절차를 대신하지 않습니다. 기록이 없는 항목은 정상으로 계산하지 않습니다. 구간별 대응과 혈압 저하 기준은 의료진 검토 전 임시값입니다.
      </p>
    </Panel>
  );
}
