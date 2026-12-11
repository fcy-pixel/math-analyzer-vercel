"use client";
/* Clean Admin login modal for unlocking destructive cloud management (delete assessments / remove classes). */
import { useEffect, useState, type FormEvent } from "react";

export function AdminLoginModal({
  open,
  onClose,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  onSuccess: (username: string) => void;
}) {
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    setPassword("");
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      const resp = await fetch("/api/admin/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setError(data.error || "登入失敗，請檢查帳號與密碼。");
        return;
      }
      onSuccess(data.username || username);
      onClose();
    } catch {
      setError("無法連接伺服器，請稍後再試。");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="admin-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="admin-modal-title" onClick={onClose}>
      <div className="admin-modal" onClick={e => e.stopPropagation()}>
        <div className="admin-modal-head">
          <h2 id="admin-modal-title">管理員登入</h2>
          <button type="button" className="admin-modal-close" onClick={onClose} aria-label="關閉">
            關閉
          </button>
        </div>
        <form onSubmit={handleSubmit} className="admin-modal-body">
          <p className="section-desc" style={{ marginBottom: 16 }}>
            登入管理員帳號後，可於雲端共用評估庫刪除舊評估或移除個別班級紀錄。
          </p>
          <div className="form-group" style={{ marginBottom: 12 }}>
            <label htmlFor="admin-username">管理員帳號</label>
            <input
              id="admin-username"
              type="text"
              autoComplete="username"
              required
              value={username}
              disabled={loading}
              onChange={e => setUsername(e.target.value)}
            />
          </div>
          <div className="form-group" style={{ marginBottom: 14 }}>
            <label htmlFor="admin-password">管理員密碼</label>
            <input
              id="admin-password"
              type="password"
              autoComplete="current-password"
              required
              autoFocus
              value={password}
              disabled={loading}
              onChange={e => setPassword(e.target.value)}
            />
          </div>
          {error && <div className="error-box">{error}</div>}
          <div className="admin-modal-actions">
            <button type="button" className="btn btn-secondary" disabled={loading} onClick={onClose}>
              取消
            </button>
            <button type="submit" className="btn btn-crimson" disabled={loading}>
              {loading ? "驗證中…" : "登入管理員"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
