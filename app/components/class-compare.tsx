"use client";
/* Cross-class comparison tab for Grade-level view. */
import { useState } from "react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, ReferenceLine, Legend, Cell,
} from "recharts";
import type { ClassAggregated, GradeComparison } from "@/lib/types";

const CLASS_COLORS = ["#667eea", "#43a047", "#f57c00", "#1e88e5", "#ab47bc", "#00897b", "#e53935", "#6d4c41"];

function rateCellClass(rate: number | null): string {
  if (rate === null) return "cmp-cell-na";
  if (rate >= 70) return "cmp-cell-ok";
  if (rate >= 55) return "cmp-cell-mid";
  return "cmp-cell-bad";
}

export function TabClassCompare({
  comparison,
  gradeAgg,
  onSelectClass,
}: {
  comparison: GradeComparison;
  gradeAgg: ClassAggregated;
  onSelectClass: (className: string) => void;
}) {
  const [questionFilter, setQuestionFilter] = useState<"all" | "weak" | "gap">("all");
  const { classNames, classMetrics, strandRows, questionRows } = comparison;

  const sortedByAvg = [...classMetrics].sort((a, b) => b.average - a.average);
  const topClass = sortedByAvg[0];
  const lowClass = sortedByAvg[sortedByAvg.length - 1];
  const avgSpread = topClass && lowClass ? Math.round((topClass.average - lowClass.average) * 10) / 10 : 0;
  const commonWeakCount = questionRows.filter(q => q.isCommonWeak).length;
  const gapCount = questionRows.filter(q => q.isClassGap).length;

  const avgChartData = classMetrics.map((m, idx) => ({
    name: m.className,
    average: m.average,
    fill: CLASS_COLORS[idx % CLASS_COLORS.length],
  }));

  const strandChartData = strandRows.map(row => {
    const entry: Record<string, string | number> = { strand: row.strand, 全級: row.gradeRate };
    for (const cls of classNames) {
      if (row.byClass[cls] !== null && row.byClass[cls] !== undefined) {
        entry[cls] = row.byClass[cls] as number;
      }
    }
    return entry;
  });

  const filteredQuestions = questionRows.filter(q => {
    if (questionFilter === "weak") return q.isCommonWeak;
    if (questionFilter === "gap") return q.isClassGap;
    return true;
  });

  return (
    <div className="card">
      <h3>各班核心表現對比（共 {classNames.length} 班 · {gradeAgg.total_students} 人）</h3>
      <div className="metrics">
        <div className="metric">
          <div className="label">全級平均分</div>
          <div className="value">{gradeAgg.class_average}%</div>
        </div>
        <div className="metric">
          <div className="label">最高平均分班別</div>
          <div className="value">{topClass ? `${topClass.className} (${topClass.average}%)` : "—"}</div>
        </div>
        <div className="metric">
          <div className="label">班際平均分差</div>
          <div className="value">{avgSpread}%</div>
        </div>
        <div className="metric">
          <div className="label">班差顯著題目（≥25%）</div>
          <div className="value">{gapCount} 題</div>
        </div>
      </div>

      <div style={{ overflowX: "auto", marginTop: 12 }}>
        <table>
          <thead>
            <tr>
              <th>班別</th>
              <th>有效人數</th>
              <th>平均分</th>
              <th>與全級差</th>
              <th>優秀 (≥85%)</th>
              <th>良好及以上 (≥70%)</th>
              <th>達標 (≥55%)</th>
              <th>需要改善 (&lt;55%)</th>
              <th>弱題數 (&lt;60%)</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {classMetrics.map(m => {
              const diff = Math.round((m.average - gradeAgg.class_average) * 10) / 10;
              const diffText = diff > 0 ? `+${diff}%` : `${diff}%`;
              return (
                <tr key={m.className}>
                  <td><strong>{m.className}</strong></td>
                  <td>{m.validStudents} / {m.totalStudents}</td>
                  <td><strong>{m.average}%</strong></td>
                  <td style={{ color: diff > 0 ? "var(--green)" : diff < 0 ? "var(--red)" : "var(--fg2)", fontWeight: 600 }}>{diffText}</td>
                  <td>{m.excellentCount} 人 ({m.excellentRate}%)</td>
                  <td>{m.goodOrAboveCount} 人 ({m.goodOrAboveRate}%)</td>
                  <td>{m.passCount} 人 ({m.passRate}%)</td>
                  <td>{m.needAttentionCount} 人 ({m.needAttentionRate}%)</td>
                  <td>{m.weakQuestionCount} 題</td>
                  <td>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => onSelectClass(m.className)}>
                      查看該班
                    </button>
                  </td>
                </tr>
              );
            })}
            <tr className="cmp-grade-row">
              <td><strong>全級合計</strong></td>
              <td><strong>{gradeAgg.valid_students} / {gradeAgg.total_students}</strong></td>
              <td><strong>{gradeAgg.class_average}%</strong></td>
              <td>—</td>
              <td>{gradeAgg.class_distribution["優秀(≥85%)"] || 0} 人</td>
              <td>{(gradeAgg.class_distribution["優秀(≥85%)"] || 0) + (gradeAgg.class_distribution["良好(70-84%)"] || 0)} 人</td>
              <td>{gradeAgg.valid_students - (gradeAgg.class_distribution["需要改善(<55%)"] || 0)} 人</td>
              <td>{gradeAgg.class_distribution["需要改善(<55%)"] || 0} 人</td>
              <td>{gradeAgg.weak_questions.length} 題</td>
              <td>—</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="two-col" style={{ marginTop: 20 }}>
        <div>
          <h3>各班平均分對比</h3>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={avgChartData}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="name" />
              <YAxis domain={[0, 100]} />
              <Tooltip formatter={(value) => [`${value}%`, "平均分"]} />
              <ReferenceLine y={gradeAgg.class_average} stroke="#333" strokeDasharray="4 4" label={`全級 ${gradeAgg.class_average}%`} />
              <Bar dataKey="average" name="平均分 (%)">
                {avgChartData.map((entry, idx) => <Cell key={idx} fill={entry.fill} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div>
          <h3>各課程範疇跨班正確率</h3>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={strandChartData}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="strand" tick={{ fontSize: 12 }} />
              <YAxis domain={[0, 100]} />
              <Tooltip formatter={(value) => `${value}%`} />
              <Legend />
              <ReferenceLine y={60} stroke="#e53935" strokeDasharray="3 3" />
              {classNames.map((cls, idx) => (
                <Bar key={cls} dataKey={cls} fill={CLASS_COLORS[idx % CLASS_COLORS.length]} />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {strandRows.length > 0 && (
        <div style={{ marginTop: 20 }}>
          <h3>各課程範疇跨班對照表</h3>
          <div style={{ overflowX: "auto" }}>
            <table>
              <thead>
                <tr>
                  <th>課程範疇</th>
                  <th>全級</th>
                  {classNames.map(cls => <th key={cls}>{cls}</th>)}
                </tr>
              </thead>
              <tbody>
                {strandRows.map(row => (
                  <tr key={row.strand}>
                    <td><strong>{row.strand}</strong></td>
                    <td className={rateCellClass(row.gradeRate)}><strong>{row.gradeRate}%</strong></td>
                    {classNames.map(cls => {
                      const val = row.byClass[cls];
                      return (
                        <td key={cls} className={rateCellClass(val)}>
                          {val !== null && val !== undefined ? `${val}%` : "—"}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {questionRows.length > 0 && (
        <div style={{ marginTop: 24 }}>
          <div className="cmp-section-head">
            <div>
              <h3>逐題跨班正確率矩陣（共 {questionRows.length} 題）</h3>
              <p style={{ fontSize: "0.82rem", color: "var(--fg2)" }}>
                綠色 ≥70% · 黃色 55–69% · 紅色 &lt;55%。可快速辨別全級共性弱點與班際差異題目。
              </p>
            </div>
            <div className="cmp-filter-group">
              <button
                type="button"
                className={`btn btn-sm ${questionFilter === "all" ? "btn-primary" : "btn-secondary"}`}
                onClick={() => setQuestionFilter("all")}
              >
                全部題目 ({questionRows.length})
              </button>
              <button
                type="button"
                className={`btn btn-sm ${questionFilter === "weak" ? "btn-primary" : "btn-secondary"}`}
                onClick={() => setQuestionFilter("weak")}
              >
                全級弱題 ({commonWeakCount})
              </button>
              <button
                type="button"
                className={`btn btn-sm ${questionFilter === "gap" ? "btn-primary" : "btn-secondary"}`}
                onClick={() => setQuestionFilter("gap")}
              >
                班差 ≥25% ({gapCount})
              </button>
            </div>
          </div>

          <div style={{ overflowX: "auto", marginTop: 8 }}>
            <table>
              <thead>
                <tr>
                  <th>題號</th>
                  <th>考核主題</th>
                  <th>範疇</th>
                  <th>全級</th>
                  {classNames.map(cls => <th key={cls}>{cls}</th>)}
                  <th>班差</th>
                  <th>標記</th>
                </tr>
              </thead>
              <tbody>
                {filteredQuestions.map(q => (
                  <tr key={q.question_ref}>
                    <td><strong>{q.question_ref}</strong></td>
                    <td>{q.topic || "—"}</td>
                    <td>{q.strand || "—"}</td>
                    <td className={rateCellClass(q.gradeRate)}><strong>{q.gradeRate}%</strong></td>
                    {classNames.map(cls => {
                      const val = q.byClass[cls];
                      return (
                        <td key={cls} className={rateCellClass(val)}>
                          {val !== null && val !== undefined ? `${val}%` : "—"}
                        </td>
                      );
                    })}
                    <td><strong>{q.spread}%</strong></td>
                    <td>
                      {q.isCommonWeak && <span className="cmp-badge cmp-badge-weak">全級弱題</span>}
                      {q.isClassGap && <span className="cmp-badge cmp-badge-gap">班差顯著</span>}
                      {!q.isCommonWeak && !q.isClassGap && <span style={{ color: "var(--fg2)" }}>—</span>}
                    </td>
                  </tr>
                ))}
                {!filteredQuestions.length && (
                  <tr>
                    <td colSpan={6 + classNames.length} style={{ textAlign: "center", color: "var(--fg2)", padding: 16 }}>
                      沒有符合篩選條件的題目。
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
