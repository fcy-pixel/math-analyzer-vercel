"use client";
/* Result-view tab components — editorial institutional styling, zero emoji clutter. */
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  PieChart, Pie, Cell, ResponsiveContainer, RadarChart, PolarGrid,
  PolarAngleAxis, PolarRadiusAxis, Radar, ReferenceLine,
} from "recharts";
import type { StudentResult, ClassAggregated, ClassInsights, PracticeResult } from "@/lib/types";
import { LEVEL_COLORS, STRAND_COLORS } from "@/lib/grading";
import { formatStudentDisplayName, studentPracticeKey } from "@/lib/grade-compare";
import { buildPracticeWorksheetHtml, downloadHtmlFile, formatChineseDate } from "@/lib/report-html";
import { downloadPracticeDocx } from "@/lib/practice-docx";

function levelTone(label: string): "excellent" | "good" | "average" | "weak" {
  if (label.includes("優秀")) return "excellent";
  if (label.includes("良好")) return "good";
  if (label.includes("一般")) return "average";
  return "weak";
}

export function TabOverview({
  agg,
  insights,
  scopeText = "全班",
  onGenerateInsights,
  generatingInsights = false,
}: {
  agg: ClassAggregated;
  insights: ClassInsights | null;
  scopeText?: string;
  onGenerateInsights?: () => void;
  generatingInsights?: boolean;
}) {
  const dist = agg.class_distribution;
  const pieData = Object.entries(dist).filter(([, v]) => v > 0).map(([k, v]) => ({ name: k, value: v }));
  const strandData = agg.strand_stats.map((s, i) => ({ name: s.strand, value: s.class_average_rate, fill: STRAND_COLORS[i % STRAND_COLORS.length] }));

  return (
    <div className="card">
      <div className="metrics">
        <div className="metric"><div className="label">分析學生數</div><div className="value">{agg.total_students} 人</div></div>
        <div className="metric"><div className="label">{scopeText}平均分</div><div className="value">{agg.class_average}%</div></div>
        <div className="metric"><div className="label">弱題數目（&lt;60%）</div><div className="value">{agg.weak_questions.length} 題</div></div>
        <div className="metric"><div className="label">需要關注學生</div><div className="value">{dist["需要改善(<55%)"] || 0} 人</div></div>
      </div>

      {insights && !insights.parse_error && insights.overall_diagnosis && (
        <div className="info-box"><strong>診斷摘要：</strong>{insights.overall_diagnosis}</div>
      )}
      {(!insights || insights.parse_error) && onGenerateInsights && (
        <div className="info-box" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <span>尚未生成「{scopeText}」AI 深度診斷與教學建議。</span>
          <button type="button" className="btn btn-primary btn-sm" disabled={generatingInsights} onClick={onGenerateInsights}>
            {generatingInsights ? "正在生成 AI 診斷…" : `生成${scopeText} AI 診斷`}
          </button>
        </div>
      )}

      <div className="two-col" style={{ marginTop: 20 }}>
        <div>
          <h3 style={{ marginBottom: 8 }}>{scopeText}成績等級分佈</h3>
          <ResponsiveContainer width="100%" height={280}>
            <PieChart>
              <Pie
                data={pieData}
                dataKey="value"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={48}
                outerRadius={90}
                paddingAngle={2}
                label={({ name, value, percent }) => `${name} ${value}人 (${((percent ?? 0) * 100).toFixed(0)}%)`}
              >
                {pieData.map(e => <Cell key={e.name} fill={LEVEL_COLORS[e.name] || "#5F697D"} />)}
              </Pie>
              <Tooltip />
            </PieChart>
          </ResponsiveContainer>
        </div>
        <div>
          <h3 style={{ marginBottom: 8 }}>各課程範疇{scopeText}正確率</h3>
          {strandData.length >= 3 ? (
            <ResponsiveContainer width="100%" height={280}>
              <RadarChart data={strandData}>
                <PolarGrid stroke="#D9DFE9" />
                <PolarAngleAxis dataKey="name" tick={{ fontSize: 12, fill: "#4B5568" }} />
                <PolarRadiusAxis domain={[0, 100]} tick={{ fontSize: 11, fill: "#5F697D" }} />
                <Radar dataKey="value" stroke="#2563EB" fill="#2563EB" fillOpacity={0.24} />
              </RadarChart>
            </ResponsiveContainer>
          ) : (
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={strandData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E6EE" />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: "#4B5568" }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 12, fill: "#4B5568" }} />
                <Tooltip />
                <ReferenceLine y={60} stroke="#C62828" strokeDasharray="3 3" label="60%" />
                <Bar dataKey="value" name="正確率 (%)" fill="#2563EB" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>
    </div>
  );
}

export function TabRanking({ agg, scopeText = "全班", showClass = false }: { agg: ClassAggregated; scopeText?: string; showClass?: boolean }) {
  const ranking = agg.student_ranking;
  const barData = [...ranking]
    .sort((a, b) => (a.percentage as number) - (b.percentage as number))
    .map(s => ({ name: showClass && s.class_name ? `[${s.class_name}] ${s.student_name}` : s.student_name, value: s.percentage }));

  return (
    <div className="card">
      <h3>{scopeText}成績排名（共 {ranking.length} 位學生）</h3>
      <div style={{ overflowX: "auto" }}>
        <table>
          <thead>
            <tr>
              <th>排名</th>
              {showClass && <th>班別</th>}
              <th>學生</th>
              <th>得分率</th>
              <th>得分</th>
              <th>表現等級</th>
            </tr>
          </thead>
          <tbody>
            {ranking.map(s => {
              const tone = levelTone(s.performance_level);
              return (
                <tr key={`${s.rank}-${s.class_name || ""}-${s.student_name}`}>
                  <td><strong>{s.rank}</strong></td>
                  {showClass && <td>{s.class_name || "—"}</td>}
                  <td>{s.student_name}</td>
                  <td><strong>{typeof s.percentage === "number" ? `${s.percentage.toFixed(1)}%` : "—"}</strong></td>
                  <td>{s.total_marks_awarded} / {s.total_marks_possible}</td>
                  <td>
                    <span className={`status-dot ${tone}`} aria-hidden="true" />
                    <span className={`status-label ${tone}`}>{s.performance_level}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <h3 style={{ marginTop: 22, marginBottom: 8 }}>{scopeText}學生得分率分佈</h3>
      <ResponsiveContainer width="100%" height={Math.max(300, ranking.length * 28)}>
        <BarChart data={barData} layout="vertical">
          <CartesianGrid strokeDasharray="3 3" stroke="#E2E6EE" />
          <XAxis type="number" domain={[0, 100]} tick={{ fill: "#4B5568", fontSize: 12 }} />
          <YAxis type="category" dataKey="name" width={showClass ? 120 : 88} tick={{ fontSize: 12, fill: "#141829" }} />
          <Tooltip formatter={(value) => [`${value}%`, "得分率"]} />
          <ReferenceLine x={60} stroke="#C62828" strokeDasharray="3 3" />
          <ReferenceLine x={agg.class_average} stroke="#1F205C" strokeDasharray="4 4" />
          <Bar dataKey="value" name="得分率 (%)" fill="#2563EB" radius={[0, 4, 4, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function TabAutoMarking({ agg, scopeText = "全班", showClass = false }: { agg: ClassAggregated; scopeText?: string; showClass?: boolean }) {
  const students = agg.student_results || [];
  const qStats = agg.question_stats || [];
  const allRefs = qStats.map(q => q.question_ref);

  return (
    <div className="card">
      <h3>自動批改與學生錯題紀錄</h3>
      <p className="section-desc" style={{ marginBottom: 14 }}>列出每位學生答錯或扣分的題目及錯誤原因，方便課堂講解與跟進。</p>

      {students.map((s, si) => {
        const displayName = formatStudentDisplayName(s, showClass);
        if (s.parse_error) {
          return <div key={si} className="warn-box"><strong>{displayName}</strong>：待覆核。{s.error}</div>;
        }
        const wrong = (s.question_results || []).filter(q => q.is_correct === false);
        if (!wrong.length) {
          return (
            <div key={si} className="success-box">
              <strong>{displayName}</strong>：全部答對（{s.question_results?.length}/{s.question_results?.length}）
            </div>
          );
        }
        return (
          <details key={si} open={wrong.length >= 3 && students.length <= 40}>
            <summary>
              {displayName}（答錯 {wrong.length} / {s.question_results?.length} 題，得分率 {s.percentage?.toFixed(0)}%）
            </summary>
            <div className="inner" style={{ overflowX: "auto" }}>
              <table>
                <thead>
                  <tr>
                    <th>題目</th>
                    <th>考核主題</th>
                    <th>學生答案</th>
                    <th>正確答案</th>
                    <th>得分</th>
                    <th>錯誤類型</th>
                    <th>錯誤說明</th>
                  </tr>
                </thead>
                <tbody>
                  {wrong.map((q, qi) => {
                    const markTag = q.teacher_mark === "cross" ? "紅筆交叉" : q.teacher_mark === "partial" ? "紅筆部分分" : "";
                    return (
                      <tr key={qi}>
                        <td><strong>{q.question_ref}</strong></td>
                        <td>{q.topic}</td>
                        <td>{q.student_answer || "—"}</td>
                        <td>{q.correct_answer || "—"}</td>
                        <td>{q.marks_awarded} / {q.marks_possible}</td>
                        <td>
                          {markTag && <span className="table-flag table-flag-mark">{markTag}</span>}
                          {q.error_type || "—"}
                        </td>
                        <td>{q.error_description || "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </details>
        );
      })}

      {allRefs.length > 0 && (
        <>
          <h3 style={{ marginTop: 22 }}>{scopeText}答錯題目一覽表</h3>
          <p className="section-desc">「錯」代表該題失分，空白代表全對。</p>
          <div style={{ overflowX: "auto", marginTop: 8 }}>
            <table>
              <thead>
                <tr>
                  {showClass && <th>班別</th>}
                  <th>學生</th>
                  {allRefs.map(r => <th key={r} style={{ textAlign: "center" }}>{r}</th>)}
                </tr>
              </thead>
              <tbody>
                {students.filter(s => !s.parse_error).map((s, si) => {
                  const qMap: Record<string, boolean | undefined> = {};
                  for (const q of (s.question_results || [])) qMap[String(q.question_ref)] = q.is_correct;
                  return (
                    <tr key={si}>
                      {showClass && <td>{s.class_name || "—"}</td>}
                      <td>{s.student_name}</td>
                      {allRefs.map(r => (
                        <td
                          key={r}
                          style={{
                            textAlign: "center",
                            color: qMap[r] === false ? "var(--crimson)" : undefined,
                            fontWeight: qMap[r] === false ? 700 : undefined,
                            background: qMap[r] === false ? "var(--crimson-tint)" : undefined,
                          }}
                        >
                          {qMap[r] === false ? "錯" : ""}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

export function TabQuestionStats({ agg, scopeText = "全班" }: { agg: ClassAggregated; scopeText?: string }) {
  const qStats = agg.question_stats;
  const barData = qStats.map(q => ({ name: q.question_ref, value: q.class_correct_rate }));

  return (
    <div className="card">
      <h3>逐題{scopeText}正確率（共 {qStats.length} 題）</h3>
      <div style={{ overflowX: "auto" }}>
        <table>
          <thead>
            <tr>
              <th>題目</th>
              <th>考核主題</th>
              <th>範疇</th>
              <th>{scopeText}正確率</th>
              <th>正確人數</th>
              <th>常見錯誤</th>
            </tr>
          </thead>
          <tbody>
            {qStats.map((q, i) => {
              const tone = q.class_correct_rate < 40 ? "weak" : q.class_correct_rate < 60 ? "average" : "excellent";
              return (
                <tr key={i}>
                  <td><strong>{q.question_ref}</strong></td>
                  <td>{q.topic}</td>
                  <td>{q.strand}</td>
                  <td><span className={`status-label ${tone}`}>{q.class_correct_rate}%</span></td>
                  <td>{q.class_correct_count} / {agg.valid_students}</td>
                  <td>{q.common_errors.slice(0, 2).join("；") || "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <h3 style={{ marginTop: 22, marginBottom: 8 }}>各題{scopeText}正確率圖表</h3>
      <ResponsiveContainer width="100%" height={300}>
        <BarChart data={barData}>
          <CartesianGrid strokeDasharray="3 3" stroke="#E2E6EE" />
          <XAxis dataKey="name" tick={{ fontSize: 12, fill: "#4B5568" }} />
          <YAxis domain={[0, 100]} tick={{ fontSize: 12, fill: "#4B5568" }} />
          <Tooltip formatter={(value) => [`${value}%`, "正確率"]} />
          <ReferenceLine y={60} stroke="#C62828" strokeDasharray="3 3" label={{ value: "60% 基準", fill: "#C62828", fontSize: 12 }} />
          <Bar dataKey="value" name="正確率 (%)" radius={[4, 4, 0, 0]}>
            {barData.map((entry, i) => (
              <Cell key={i} fill={entry.value < 40 ? "#D63031" : entry.value < 60 ? "#F59E0B" : "#059669"} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function TabHeatmap({ agg, scopeText = "全班", showClass = false }: { agg: ClassAggregated; scopeText?: string; showClass?: boolean }) {
  const qStats = agg.question_stats;
  const students = agg.student_results.filter(s => !s.parse_error);
  const allRefs = qStats.map(q => q.question_ref);

  return (
    <div className="card">
      <h3>學生與題目答對熱圖</h3>
      <p className="section-desc" style={{ marginBottom: 10 }}>
        <span className="status-dot excellent" />答對
        <span style={{ marginInline: 12 }}><span className="status-dot weak" />答錯</span>
        <span><span className="status-dot average" />未作答</span>
      </p>
      <div className="heatmap-grid">
        <table>
          <thead>
            <tr>
              {showClass && <th>班別</th>}
              <th>學生</th>
              {allRefs.map(r => <th key={r} style={{ textAlign: "center" }}>{r}</th>)}
            </tr>
          </thead>
          <tbody>
            {students.map((s, si) => {
              const qMap: Record<string, boolean | undefined> = {};
              for (const q of (s.question_results || [])) qMap[String(q.question_ref)] = q.is_correct;
              return (
                <tr key={si}>
                  {showClass && <td>{s.class_name || "—"}</td>}
                  <td>{s.student_name}</td>
                  {allRefs.map(r => {
                    const v = qMap[r];
                    const cls = v === true ? "correct" : v === false ? "wrong" : "na";
                    return <td key={r} className={cls}>{v === true ? "✓" : v === false ? "✗" : "—"}</td>;
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <h3 style={{ marginTop: 22, marginBottom: 10 }}>各題{scopeText}正確率總覽</h3>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(76px, 1fr))", gap: 8 }}>
        {qStats.map(q => {
          const tone = q.class_correct_rate < 40 ? "weak" : q.class_correct_rate < 60 ? "average" : "excellent";
          return (
            <div key={q.question_ref} style={{ padding: "8px 10px", border: "1px solid var(--border)", borderRadius: 6, textAlign: "center", background: "var(--bg-page)" }}>
              <div style={{ fontWeight: 700, fontSize: "var(--text-sm)" }}>{q.question_ref}</div>
              <div className={`status-label ${tone}`}>{q.class_correct_rate}%</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function TabWeakDiagnosis({
  agg,
  insights,
  scopeText = "全班",
  onGenerateInsights,
  generatingInsights = false,
}: {
  agg: ClassAggregated;
  insights: ClassInsights | null;
  scopeText?: string;
  onGenerateInsights?: () => void;
  generatingInsights?: boolean;
}) {
  const weakQ = agg.weak_questions;
  const strandStats = agg.strand_stats;
  const barData = weakQ.map(q => ({ name: q.question_ref, value: q.class_correct_rate }));

  return (
    <div className="card">
      {weakQ.length > 0 && (
        <>
          <h3>弱題排行榜（正確率低於 60%，共 {weakQ.length} 題）</h3>
          <div style={{ overflowX: "auto" }}>
            <table>
              <thead>
                <tr>
                  <th>排名</th>
                  <th>題目</th>
                  <th>{scopeText}正確率</th>
                  <th>正確人數</th>
                  <th>考核主題</th>
                  <th>範疇</th>
                  <th>常見錯誤</th>
                </tr>
              </thead>
              <tbody>
                {weakQ.map(q => {
                  const tone = q.class_correct_rate < 40 ? "weak" : "average";
                  return (
                    <tr key={q.rank}>
                      <td><strong>{q.rank}</strong></td>
                      <td><strong>{q.question_ref}</strong></td>
                      <td>
                        <span className={`status-dot ${tone}`} aria-hidden="true" />
                        <span className={`status-label ${tone}`}>{q.class_correct_rate}%</span>
                      </td>
                      <td>{q.class_correct_count} / {agg.valid_students}</td>
                      <td>{q.topic}</td>
                      <td>{q.strand}</td>
                      <td>{q.common_errors.slice(0, 2).join("；") || "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div style={{ marginTop: 14 }}>
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={barData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E6EE" />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: "#4B5568" }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 12, fill: "#4B5568" }} />
                <Tooltip formatter={(value) => [`${value}%`, "正確率"]} />
                <ReferenceLine y={60} stroke="#C62828" strokeDasharray="3 3" />
                <Bar dataKey="value" name="正確率 (%)" radius={[4, 4, 0, 0]}>
                  {barData.map((e, i) => <Cell key={i} fill={e.value < 40 ? "#D63031" : "#F59E0B"} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </>
      )}

      {strandStats.length > 0 && (
        <>
          <h3 style={{ marginTop: 22 }}>各課程範疇表現</h3>
          {strandStats.map(s => {
            const cls = s.status === "弱項" ? "weak" : s.status === "一般" ? "mid" : "strong";
            const tone = s.status === "弱項" ? "weak" : s.status === "一般" ? "average" : "excellent";
            return (
              <div key={s.strand} className={`strand-bar ${cls}`}>
                <div>
                  <span className={`status-dot ${tone}`} aria-hidden="true" />
                  <strong>{s.strand}</strong>
                  <span style={{ marginLeft: 10, fontWeight: 700 }}>{s.class_average_rate}%</span>
                  <span style={{ marginLeft: 8, fontSize: "var(--text-sm)", color: "var(--ink-secondary)" }}>（{s.status}）</span>
                </div>
                <span style={{ fontSize: "var(--text-sm)", color: "var(--ink-secondary)" }}>
                  涉及題目：{s.questions.slice(0, 6).join("、")}{s.questions.length > 6 ? "…" : ""}
                </span>
              </div>
            );
          })}
        </>
      )}

      {(!insights || insights.parse_error) && onGenerateInsights && (
        <div className="info-box" style={{ marginTop: 18, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <span>尚未生成「{scopeText}」AI 弱點深度分析。</span>
          <button type="button" className="btn btn-primary btn-sm" disabled={generatingInsights} onClick={onGenerateInsights}>
            {generatingInsights ? "正在生成 AI 分析…" : `生成${scopeText} AI 弱點分析`}
          </button>
        </div>
      )}

      {insights && !insights.parse_error && insights.weak_strand_analysis?.length > 0 && (
        <>
          <h3 style={{ marginTop: 22 }}>AI 弱點深度分析</h3>
          {insights.weak_strand_analysis.map((ws, i) => (
            <details key={i}>
              <summary>{ws.strand}（{scopeText}正確率：{ws.class_average_rate}%）</summary>
              <div className="inner">
                {ws.key_issues?.map((issue, j) => <div key={j} style={{ marginBottom: 4 }}>• {issue}</div>)}
                {ws.misconception && <div className="warn-box"><strong>可能的概念誤解：</strong>{ws.misconception}</div>}
                {ws.curriculum_link && <div className="info-box"><strong>課程連結：</strong>{ws.curriculum_link}</div>}
              </div>
            </details>
          ))}
        </>
      )}

      {insights && !insights.parse_error && insights.error_type_analysis && (
        <>
          <h3 style={{ marginTop: 22, marginBottom: 10 }}>錯誤類型分析</h3>
          <div className="two-col">
            <div style={{ padding: 14, border: "1px solid var(--border)", borderRadius: 6, background: "var(--bg-page)" }}>
              <h4 style={{ marginBottom: 6 }}>概念性誤解</h4>
              <p style={{ fontSize: "var(--text-body)", color: "var(--ink-secondary)" }}>{insights.error_type_analysis.conceptual || "—"}</p>
            </div>
            <div style={{ padding: 14, border: "1px solid var(--border)", borderRadius: 6, background: "var(--bg-page)" }}>
              <h4 style={{ marginBottom: 6 }}>程序性錯誤</h4>
              <p style={{ fontSize: "var(--text-body)", color: "var(--ink-secondary)" }}>{insights.error_type_analysis.procedural || "—"}</p>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export function TabTeaching({
  insights,
  scopeText = "全班",
  onGenerateInsights,
  generatingInsights = false,
}: {
  insights: ClassInsights | null;
  scopeText?: string;
  onGenerateInsights?: () => void;
  generatingInsights?: boolean;
}) {
  if (!insights || insights.parse_error) {
    return (
      <div className="card">
        <div className="info-box" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <span>教學建議需要先生成「{scopeText}」AI 分析才能顯示。</span>
          {onGenerateInsights && (
            <button type="button" className="btn btn-primary btn-sm" disabled={generatingInsights} onClick={onGenerateInsights}>
              {generatingInsights ? "正在生成 AI 建議…" : `生成${scopeText} AI 教學建議`}
            </button>
          )}
        </div>
      </div>
    );
  }
  const recs = [...(insights.teaching_recommendations || [])].sort((a, b) => {
    const order: Record<string, number> = { "高": 0, "中": 1, "低": 2 };
    return (order[a.priority] ?? 2) - (order[b.priority] ?? 2);
  });

  return (
    <div className="card">
      {recs.length > 0 && (
        <>
          <h3>補救教學建議</h3>
          {recs.map((r, i) => {
            const tone = r.priority === "高" ? "weak" : r.priority === "中" ? "average" : "excellent";
            return (
              <details key={i} open={i === 0}>
                <summary>
                  <span className={`status-dot ${tone}`} aria-hidden="true" />
                  {r.strand}：{r.strategy}
                </summary>
                <div className="inner">
                  <p style={{ marginBottom: 8 }}>
                    <strong>優先級：</strong>{r.priority}
                    <span style={{ marginLeft: 16 }}><strong>建議時程：</strong>{r.timeline}</span>
                  </p>
                  {r.activities?.length > 0 && (
                    <>
                      <p style={{ fontWeight: 600, marginBottom: 4 }}>建議教學活動：</p>
                      {r.activities.map((a, j) => <div key={j} style={{ marginBottom: 4 }}>• {a}</div>)}
                    </>
                  )}
                </div>
              </details>
            );
          })}
        </>
      )}
      {insights.attention_students_note && (
        <>
          <h3 style={{ marginTop: 20 }}>需要個別關注的學生群組</h3>
          <div className="warn-box">{insights.attention_students_note}</div>
        </>
      )}
      {insights.positive_findings && (
        <>
          <h3 style={{ marginTop: 20 }}>{scopeText}學習亮點</h3>
          <div className="success-box">{insights.positive_findings}</div>
        </>
      )}
    </div>
  );
}

export function TabPractice({
  agg,
  grade,
  scopeLabel = "全班",
  showClass = false,
  practiceNumQ,
  setPracticeNumQ,
  practiceDiff,
  setPracticeDiff,
  practiceResults,
  practiceLoading,
  generatePractice,
  generateAllPractice,
  batchPracticeRunning,
  batchPracticeProgress,
}: {
  agg: ClassAggregated;
  grade: string;
  scopeLabel?: string;
  showClass?: boolean;
  practiceNumQ: number;
  setPracticeNumQ: (n: number) => void;
  practiceDiff: string;
  setPracticeDiff: (d: string) => void;
  practiceResults: Record<string, PracticeResult>;
  practiceLoading: string | null;
  generatePractice: (studentKey: string, studentName: string, weak: Record<string, unknown>[], type: string, all?: Record<string, unknown>[]) => void;
  generateAllPractice: () => void;
  batchPracticeRunning: boolean;
  batchPracticeProgress: { done: number; total: number };
}) {
  const students = agg.student_results.filter(s => !s.parse_error);
  const withErrors: { s: StudentResult; key: string; wrong: Record<string, unknown>[] }[] = [];
  const perfect: { s: StudentResult; key: string; all: Record<string, unknown>[] }[] = [];
  for (const s of students) {
    const key = studentPracticeKey(s);
    const wrong = (s.question_results || []).filter(q => !q.is_correct);
    if (wrong.length) withErrors.push({ s, key, wrong: wrong as unknown as Record<string, unknown>[] });
    else if (s.question_results?.length) perfect.push({ s, key, all: s.question_results as unknown as Record<string, unknown>[] });
  }

  const visibleReadyEntries = students
    .map(s => ({ s, key: studentPracticeKey(s), result: practiceResults[studentPracticeKey(s)] }))
    .filter(({ result }) => result && !result.parse_error && (result.practice_questions?.length || 0) > 0)
    .map(({ s, result }) => ({ studentName: formatStudentDisplayName(s, showClass), result }));

  return (
    <div className="card">
      <h3>弱點針對練習</h3>
      <p className="section-desc" style={{ marginBottom: 14 }}>按每位學生的答錯題目與弱點，生成對應難度的相似題型工作紙（A4 可直接列印）。</p>
      <div className="form-row">
        <div className="form-group">
          <label htmlFor="practice-count">每人題目數量</label>
          <input id="practice-count" type="number" min={1} max={15} value={practiceNumQ} onChange={e => setPracticeNumQ(parseInt(e.target.value) || 5)} />
        </div>
        <div className="form-group">
          <label htmlFor="practice-diff">題目難度</label>
          <select id="practice-diff" value={practiceDiff} onChange={e => setPracticeDiff(e.target.value)}>
            <option>簡單</option>
            <option>適中</option>
            <option>進階</option>
          </select>
        </div>
      </div>

      <div style={{ margin: "6px 0 18px 0", display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <button type="button" className="btn btn-primary btn-sm" disabled={batchPracticeRunning} onClick={generateAllPractice}>
          {batchPracticeRunning ? `生成中（${batchPracticeProgress.done}/${batchPracticeProgress.total}）…` : `一鍵生成${scopeLabel}所有學生練習`}
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={!visibleReadyEntries.length}
          onClick={() => {
            if (!visibleReadyEntries.length) return;
            const html = buildPracticeWorksheetHtml(visibleReadyEntries, grade);
            downloadHtmlFile(`數學弱點練習_${grade}_${scopeLabel}_${formatChineseDate()}.html`, html);
          }}
        >
          下載{scopeLabel}練習工作紙 (HTML)
        </button>
      </div>

      {withErrors.map(({ s, key, wrong }) => {
        const pr = practiceResults[key];
        const displayName = formatStudentDisplayName(s, showClass);
        return (
          <details key={key}>
            <summary>{displayName}（答錯 {wrong.length} 題，得分率 {s.percentage?.toFixed(0)}%）</summary>
            <div className="inner">
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button type="button" className="btn btn-primary btn-sm" disabled={practiceLoading === key} onClick={() => generatePractice(key, s.student_name, wrong, "weakness")}>
                  {practiceLoading === key ? "生成中…" : `生成 ${practiceNumQ} 道練習題`}
                </button>
                {pr && !pr.parse_error && (pr.practice_questions?.length || 0) > 0 && (
                  <>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => downloadHtmlFile(`數學弱點練習_${grade}_${displayName}_${formatChineseDate()}.html`, buildPracticeWorksheetHtml([{ studentName: displayName, result: pr }], grade))}
                    >
                      下載工作紙 (HTML)
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={async () => {
                        try {
                          await downloadPracticeDocx([{ studentName: displayName, result: pr }], grade, `數學弱點練習_${grade}_${displayName}_${formatChineseDate()}.docx`);
                        } catch (e) {
                          alert("DOCX 生成失敗：" + (e instanceof Error ? e.message : String(e)));
                        }
                      }}
                    >
                      下載 DOCX（含公式）
                    </button>
                  </>
                )}
              </div>
              {pr && !pr.parse_error && <PracticeDisplay result={pr} />}
            </div>
          </details>
        );
      })}

      {perfect.map(({ s, key, all }) => {
        const pr = practiceResults[key];
        const displayName = formatStudentDisplayName(s, showClass);
        return (
          <details key={key}>
            <summary>{displayName}（全對，得分率 {s.percentage?.toFixed(0)}%）</summary>
            <div className="inner">
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button type="button" className="btn btn-primary btn-sm" disabled={practiceLoading === key} onClick={() => generatePractice(key, s.student_name, [], "consolidation", all)}>
                  {practiceLoading === key ? "生成中…" : "生成鞏固延伸練習"}
                </button>
                {pr && !pr.parse_error && (pr.practice_questions?.length || 0) > 0 && (
                  <>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => downloadHtmlFile(`數學鞏固延伸練習_${grade}_${displayName}_${formatChineseDate()}.html`, buildPracticeWorksheetHtml([{ studentName: displayName, result: pr }], grade))}
                    >
                      下載工作紙 (HTML)
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={async () => {
                        try {
                          await downloadPracticeDocx([{ studentName: displayName, result: pr }], grade, `數學鞏固延伸練習_${grade}_${displayName}_${formatChineseDate()}.docx`);
                        } catch (e) {
                          alert("DOCX 生成失敗：" + (e instanceof Error ? e.message : String(e)));
                        }
                      }}
                    >
                      下載 DOCX（含公式）
                    </button>
                  </>
                )}
              </div>
              {pr && !pr.parse_error && <PracticeDisplay result={pr} />}
            </div>
          </details>
        );
      })}
    </div>
  );
}

function PracticeDisplay({ result }: { result: PracticeResult }) {
  return (
    <div style={{ marginTop: 14 }}>
      {result.weakness_summary && <div className="info-box">{result.weakness_summary}</div>}
      {(result.practice_questions || []).map(q => (
        <details key={q.question_number} open>
          <summary>第 {q.question_number} 題（{q.question_type}）：針對 {q.targeted_weakness}</summary>
          <div className="inner">
            <p style={{ fontSize: "var(--text-sm)", color: "var(--ink-secondary)" }}>
              <strong>範疇：</strong>{q.strand}
              <span style={{ marginLeft: 14 }}><strong>主題：</strong>{q.topic}</span>
            </p>
            <p style={{ margin: "10px 0", whiteSpace: "pre-wrap" }}><strong>題目：</strong>{q.question_text}</p>
            {q.hints && <p style={{ fontSize: "var(--text-sm)", color: "var(--ink-secondary)", marginBottom: 8 }}>提示：{q.hints}</p>}
            <details>
              <summary>查看答案及解題步驟</summary>
              <div className="inner">
                <p><strong>答案：</strong>{q.answer}</p>
                {q.solution_steps?.length > 0 && (
                  <div style={{ marginTop: 8 }}>
                    <p><strong>解題步驟：</strong></p>
                    {q.solution_steps.map((s, i) => <div key={i}>{i + 1}. {s}</div>)}
                  </div>
                )}
                {q.explanation && <p style={{ fontSize: "var(--text-sm)", color: "var(--ink-secondary)", marginTop: 8 }}>設計理由：{q.explanation}</p>}
              </div>
            </details>
          </div>
        </details>
      ))}
      {result.study_tips?.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <h4 style={{ marginBottom: 6 }}>學習建議</h4>
          {result.study_tips.map((t, i) => <div key={i}>• {t}</div>)}
        </div>
      )}
    </div>
  );
}
