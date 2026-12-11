"use client";

import { WARDS } from "@/lib/demo/hospital-data";
import type { AdmissionStatus } from "@/lib/hospital/types";
import { Badge, Panel } from "@/components/ui/primitives";
import { useHospital } from "./HospitalContext";
import { useMemo } from "react";
import { CARE_PLAN } from "@/lib/demo/care-data";
import { demoClock } from "@/lib/demo/clock";
import { formatDateTime } from "@/lib/hospital/derive";
import { DETERIORATION_VERSION, deteriorationBoard } from "@/lib/hospital/deterioration";
import { BAND_TONE } from "./DeteriorationPanel";
import { SKIN_PRIORITY_VERSION, SKIN_RULES, skinPriorityBoard } from "@/lib/hospital/skin-priority";

const BED_CLASS: Record<AdmissionStatus, string> = { 재원: "s-admitted", "퇴원 예정": "s-discharge", "외출·외박": "s-leave" };

export function WardView() {
  const { patients, state, dispatch } = useHospital();
  const totalBeds = WARDS.reduce((a, w) => a + w.rooms.reduce((b, r) => b + r.beds.length, 0), 0);
  const count = (s: AdmissionStatus) => patients.filter((p) => p.status === s).length;

  const open = (id: string) => {
    dispatch({ type: "selectPatient", patientId: id });
    dispatch({ type: "setView", view: "summary" });
  };

  const { now } = demoClock(state.demoShiftMin);
  const skin = useMemo(() => {
    const byId = new Map(patients.map((p) => [p.id, p]));
    const rows = skinPriorityBoard(patients, { events: state.careEvents, plan: CARE_PLAN, now }).map((r) => ({ r, p: byId.get(r.patientId)! }));
    return {
      listed: rows.filter((x) => x.r.flagged).sort((a, b) => a.p.ward.localeCompare(b.p.ward) || a.r.wardRank! - b.r.wardRank!),
      scoredCount: rows.filter((x) => x.r.status === "scored").length,
      excluded: rows.filter((x) => x.r.status === "not_applicable")
    };
  }, [patients, state.careEvents, now]);

  const watch = useMemo(() => {
    const byId = new Map(patients.map((p) => [p.id, p]));
    return deteriorationBoard(patients, now).map((d) => ({ d, p: byId.get(d.patientId)! }));
  }, [patients, now]);
  const watchNow = watch.filter((x) => x.d.needsCheck);

  return (
    <>
      <Panel title={`활력징후 확인 순서 (지금 확인 ${watchNow.length}명)`} id="vital-watch" actions={<Badge tone="demo">NEWS2 방식 · {DETERIORATION_VERSION} · 기준 임상 검토 전</Badge>} flush>
        <p className="muted small" style={{ margin: "8px 12px" }}>
          기록된 활력징후에 NEWS2 점수표를 적용해 <strong>먼저 가 볼 순서</strong>로 정렬했습니다. 진단이나 응급 판단이 아니며 병원의 응급 호출 절차를 대신하지 않습니다. 기록이 없는 항목은 정상으로 계산하지 않습니다.
        </p>
        <div className="tbl-wrap">
          <table className="tbl" data-testid="vital-watch">
            <thead>
              <tr>
                <th>병동</th>
                <th>환자</th>
                <th className="num">점수</th>
                <th>구간</th>
                <th>근거 (기록값 → 점수)</th>
                <th>마지막 측정</th>
                <th>확인</th>
              </tr>
            </thead>
            <tbody>
              {watch.map(({ d, p }) => (
                <tr key={p.id} data-testid={`watch-row-${p.id}`} className={d.needsCheck ? "watch-now" : undefined}>
                  <td>{p.ward}</td>
                  <td><button type="button" className="btn btn-sm" onClick={() => open(p.id)} aria-label={`${p.name} 환자 요약 열기`}>{p.name}</button> <span className="muted small">{p.room}-{p.bed}</span></td>
                  <td className="num">{d.score && d.score.band !== "데이터 부족" ? d.score.total : "—"}</td>
                  <td>
                    {d.score ? <Badge tone={d.stale ? "outline" : BAND_TONE[d.score.band]}>{d.score.band}</Badge> : <Badge tone="outline">기록 없음</Badge>}
                    {d.bpDrop && !d.stale ? <> <Badge tone="amber">혈압 저하</Badge></> : null}
                    {d.score && !d.score.complete && d.score.band !== "데이터 부족" ? <span className="muted small"> 부분 {d.score.recorded}/7</span> : null}
                  </td>
                  <td className="small">{d.reasons.length ? d.reasons.join(" · ") : <span className="muted">점수 항목 없음</span>}</td>
                  <td className="nowrap">{d.score ? formatDateTime(d.score.at) : "—"}{d.stale ? <span className="muted small"> · {d.hoursSince}시간 전</span> : null}</td>
                  <td>{d.needsCheck ? (state.checkedVitals.includes(d.score!.vitalId) ? <Badge tone="green">확인함</Badge> : <Badge tone="amber">확인 필요</Badge>) : <span className="muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="피부·체위 확인 순서" id="skin-priority" actions={<Badge tone="demo">규칙 {SKIN_PRIORITY_VERSION} · 가중치 임상 검토 전</Badge>} flush>
        <p className="muted small" data-testid="skin-priority-note" style={{ margin: "8px 12px" }}>
          기록된 사실만으로 정한 <strong>확인 순서</strong>입니다. 질병 판단이나 발생 가능성 수치가 아니며, &lsquo;기록 공백&rsquo;은 케어를 하지 않았다는 뜻이 아닙니다.
          이동에 도움이 필요한 재원 환자 {skin.scoredCount}명 대상 · 병동별 상위 {SKIN_RULES.wardTopN}명까지 표시.
        </p>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>병동</th>
                <th className="num">순서</th>
                <th>환자</th>
                <th className="num">점수</th>
                <th>확인 근거 (기록 사실)</th>
                <th>데이터 부족</th>
                <th>마지막 피부 확인</th>
              </tr>
            </thead>
            <tbody>
              {skin.listed.length === 0 && (
                <tr><td colSpan={7} className="muted">표시할 항목이 없습니다.</td></tr>
              )}
              {skin.listed.map(({ r, p }) => (
                <tr key={p.id} data-testid={`skin-row-${p.id}`}>
                  <td>{p.ward}</td>
                  <td className="num">{r.wardRank}</td>
                  <td>
                    <button type="button" className="btn btn-sm" onClick={() => open(p.id)} aria-label={`${p.name} 환자 요약 열기`}>{p.name}</button>{" "}
                    <span className="muted small">{p.room}-{p.bed}</span>
                  </td>
                  <td className="num">{r.score}</td>
                  <td>{r.reasons.map((x) => <div key={x.key}>{x.text} <span className="muted small">+{x.points}</span></div>)}</td>
                  <td className="muted small">{r.insufficient.length ? r.insufficient.join(", ") : "—"}</td>
                  <td>{r.lastSkinCheckAt ? formatDateTime(r.lastSkinCheckAt) : "기록 없음"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {skin.excluded.length > 0 && (
          <p className="muted small" style={{ margin: "8px 12px" }}>
            대상 아님: {skin.excluded.map(({ r, p }) => `${p.name} (${r.note})`).join(" · ")}
          </p>
        )}
      </Panel>

      <Panel title="병동 재원 현황 (Census)" id="census" actions={<Badge tone="demo">합성 데이터 · 2026-11-03 기준</Badge>} flush>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>병동</th>
                <th className="num">병상</th>
                <th className="num">재원</th>
                <th className="num">퇴원 예정</th>
                <th className="num">외출·외박</th>
                <th className="num">빈 병상</th>
                <th className="num">가동률</th>
              </tr>
            </thead>
            <tbody>
              {WARDS.map((w) => {
                const beds = w.rooms.reduce((a, r) => a + r.beds.length, 0);
                const ps = patients.filter((p) => p.ward === w.id);
                return (
                  <tr key={w.id}>
                    <td>{w.name} <span className="muted small">{w.floor}</span></td>
                    <td className="num">{beds}</td>
                    <td className="num">{ps.filter((p) => p.status === "재원").length}</td>
                    <td className="num">{ps.filter((p) => p.status === "퇴원 예정").length}</td>
                    <td className="num">{ps.filter((p) => p.status === "외출·외박").length}</td>
                    <td className="num">{beds - ps.length}</td>
                    <td className="num">{Math.round((ps.length / beds) * 100)}%</td>
                  </tr>
                );
              })}
              <tr>
                <th>합계</th>
                <th className="num">{totalBeds}</th>
                <th className="num">{count("재원")}</th>
                <th className="num">{count("퇴원 예정")}</th>
                <th className="num">{count("외출·외박")}</th>
                <th className="num">{totalBeds - patients.length}</th>
                <th className="num">{Math.round((patients.length / totalBeds) * 100)}%</th>
              </tr>
            </tbody>
          </table>
        </div>
      </Panel>

      <div className="legend" aria-label="범례">
        <span><i style={{ background: "var(--primary)" }} />재원</span>
        <span><i style={{ background: "var(--teal)" }} />퇴원 예정</span>
        <span><i style={{ background: "#8b8fa3" }} />외출·외박</span>
        <span><i style={{ background: "#eff1f4", border: "1px solid var(--border)" }} />빈 병상</span>
        <span className="muted">침상을 선택하면 환자 요약으로 이동합니다.</span>
      </div>

      {WARDS.map((w) => (
        <Panel key={w.id} title={`${w.name} 병상 배치`} id={`ward-${w.id}`}>
          <div className="ward-grid">
            {w.rooms.map((r) => (
              <div className="room" key={r.room}>
                <div className="room-name">{r.room}호 · {r.beds.length}인실</div>
                <div className="beds">
                  {r.beds.map((b) => {
                    const p = patients.find((x) => x.ward === w.id && x.room === r.room && x.bed === b);
                    if (!p)
                      return (
                        <div key={b} className="bed empty" aria-label={`${r.room}호 ${b}번 빈 병상`}>
                          <span className="b-no">{b}번</span>
                          <span>빈 병상</span>
                        </div>
                      );
                    return (
                      <button
                        key={b}
                        type="button"
                        className={`bed ${BED_CLASS[p.status]} ${p.id === state.selectedPatientId ? "selected" : ""}`}
                        onClick={() => open(p.id)}
                        aria-label={`${r.room}호 ${b}번 ${p.name} ${p.status}`}
                      >
                        <span className="b-no">{b}번 · {p.status}</span>
                        <span className="b-name">{p.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </Panel>
      ))}
    </>
  );
}
