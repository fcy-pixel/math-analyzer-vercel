"use client";
/* Shared Cloud Assessment Hub (Cloudflare D1) — visible to all @keitsz.edu.hk teachers. */
import type { CloudAssessmentSummary } from "@/lib/types";

function formatShortTime(iso: string): string {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    return d.toLocaleString("zh-HK", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return iso.slice(0, 16);
  }
}

export function CloudHub({
  available,
  loading,
  syncing,
  isAdmin,
  assessments,
  activeCloudId,
  notice,
  onRefresh,
  onSelect,
  onNewAssessment,
  onDelete,
}: {
  available: boolean;
  loading: boolean;
  syncing: boolean;
  isAdmin: boolean;
  assessments: CloudAssessmentSummary[];
  activeCloudId: string | null;
  notice: { type: "success" | "error" | "info"; text: string } | null;
  onRefresh: () => void;
  onSelect: (id: string) => void;
  onNewAssessment: () => void;
  onDelete: (item: CloudAssessmentSummary) => void;
}) {
  return (
    <section className="cloud-hub sheet" aria-label="雲端共用評估庫">
      <div className="cloud-hub-head">
        <div>
          <h2>雲端共用評估庫（所有已批改數據）</h2>
          <p className="cloud-hub-sub">
            {available
              ? isAdmin
                ? "管理員模式已啟用：可查看、協作批改，並可刪除雲端評估或班別紀錄。"
                : "無須登入即可直接查看所有已掃描評估、共用答案鍵及分班／全級報表；如需刪除舊紀錄請於右上角登入管理員。"
              : "本機離線開發模式（未連接 Cloudflare D1）；部署上線後自動啟用全校雲端共享。"}
          </p>
        </div>
        <div className="cloud-hub-actions">
          {syncing && <span className="cloud-sync-pill">正在同步至雲端…</span>}
          <button type="button" className="btn btn-secondary btn-sm" disabled={loading || syncing} onClick={onRefresh}>
            {loading ? "載入中…" : "重新整理"}
          </button>
          <button type="button" className="btn btn-primary btn-sm" disabled={syncing} onClick={onNewAssessment}>
            建立新評估
          </button>
        </div>
      </div>

      {notice && (
        <div style={{ padding: "0 20px" }}>
          <div className={notice.type === "error" ? "error-box" : notice.type === "info" ? "info-box" : "success-box"}>
            {notice.text}
          </div>
        </div>
      )}

      {available && (
        <div className="cloud-hub-body">
          {loading && !assessments.length ? (
            <p className="cloud-empty">正在讀取雲端共用評估清單…</p>
          ) : assessments.length > 0 ? (
            <div className="cloud-grid">
              {assessments.map(item => {
                const isActive = item.id === activeCloudId;
                return (
                  <article key={item.id} className={`cloud-card ${isActive ? "is-active" : ""}`}>
                    <div className="cloud-card-top">
                      <span className="cloud-grade-tag">{item.grade}</span>
                      <strong className="cloud-card-title">{item.title}</strong>
                      {isActive && <span className="cloud-active-tag">目前使用中</span>}
                    </div>
                    <div className="cloud-card-meta">
                      <span>共用答案鍵：{item.questionCount} 題{item.answerKeyName ? `（${item.answerKeyName}）` : ""}</span>
                      <span>更新：{formatShortTime(item.updatedAt)}{item.updatedBy ? ` · ${item.updatedBy.split(" ")[0]}` : ""}</span>
                    </div>
                    <div className="cloud-class-strip">
                      {item.classes.length > 0 ? (
                        item.classes.map(c => (
                          <span key={c.className} className="cloud-class-badge">
                            {c.className} {c.averageScore}%（{c.studentCount}人）
                          </span>
                        ))
                      ) : (
                        <span className="cloud-class-pending">已備妥共用答案鍵，待各班老師上傳試卷</span>
                      )}
                    </div>
                    <div className="cloud-card-footer">
                      <button
                        type="button"
                        className={`btn btn-sm ${isActive ? "btn-secondary" : "btn-primary"}`}
                        disabled={syncing}
                        onClick={() => onSelect(item.id)}
                      >
                        {isActive ? "重新載入最新" : "查看及協作"}
                      </button>
                      {isAdmin && (
                        <button
                          type="button"
                          className="btn btn-danger-ghost btn-sm"
                          disabled={syncing}
                          onClick={() => onDelete(item)}
                        >
                          刪除
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <p className="cloud-empty">
              雲端尚未有已儲存的評估。請於下方上傳答案鍵並按「分析並發布共用答案鍵至雲端」，或批改第一班後系統將自動儲存至雲端。
            </p>
          )}
        </div>
      )}
    </section>
  );
}
