"use client";

import { useEffect, useState, useCallback } from "react";

/**
 * Google Identity Services 登入閘門
 * 限制：只允許 hosted domain (hd) 為 ALLOWED_DOMAIN 的 Google 帳號通過
 * 通過後 token 存於 localStorage，預設 30 天免重新登入
 */

const ALLOWED_DOMAIN = "keitsz.edu.hk";
const STORAGE_KEY = "ksz_auth_v1";
const SESSION_DAYS = 30;

declare global {
  interface Window {
    google?: any;
  }
}

interface AuthInfo {
  email: string;
  name: string;
  picture: string;
  hd: string;
  exp: number;
}

function parseJwt(token: string): any {
  try {
    const base64Url = token.split(".")[1];
    const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
    const json = decodeURIComponent(
      atob(base64)
        .split("")
        .map((c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
        .join("")
    );
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export default function AuthGate({ children }: { children: React.ReactNode }) {
  const [auth, setAuth] = useState<AuthInfo | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scriptLoaded, setScriptLoaded] = useState(false);

  const clientId =
    process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ||
    "623198168089-oht8mb2d4pi444g4imks1ncn1sdgkg44.apps.googleusercontent.com";

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const info: AuthInfo = JSON.parse(raw);
        if (info.exp > Date.now() && info.hd === ALLOWED_DOMAIN) {
          setAuth(info);
        } else {
          localStorage.removeItem(STORAGE_KEY);
        }
      }
    } catch {}
    setReady(true);
  }, []);

  useEffect(() => {
    if (auth || !ready) return;
    if (document.getElementById("gis-script")) {
      setScriptLoaded(true);
      return;
    }
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.defer = true;
    s.id = "gis-script";
    s.onload = () => setScriptLoaded(true);
    document.body.appendChild(s);
  }, [auth, ready]);

  const handleCredential = useCallback((resp: any) => {
    const payload = parseJwt(resp.credential);
    if (!payload) {
      setError("登入回應無效，請再試一次。");
      return;
    }
    const hd = payload.hd || (payload.email || "").split("@")[1];
    if (hd !== ALLOWED_DOMAIN) {
      setError(`此系統只供 @${ALLOWED_DOMAIN} 教師帳號使用。目前帳號：${payload.email || "未知"}`);
      return;
    }
    if (payload.email_verified === false) {
      setError("Google 帳號電郵尚未驗證，無法登入。");
      return;
    }
    const info: AuthInfo = {
      email: payload.email,
      name: payload.name || payload.email,
      picture: payload.picture || "",
      hd,
      exp: Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000,
    };
    fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ credential: resp.credential }),
    })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) {
          setError(data.error || "伺服器登入驗證失敗，請再試一次。");
          return;
        }
        localStorage.setItem(STORAGE_KEY, JSON.stringify(info));
        setAuth(info);
        setError(null);
      })
      .catch(() => setError("無法連接伺服器進行登入驗證，請檢查網絡後再試。"));
  }, []);

  useEffect(() => {
    if (auth) return;
    if (!scriptLoaded || !clientId) return;
    if (!window.google?.accounts?.id) return;

    window.google.accounts.id.initialize({
      client_id: clientId,
      callback: handleCredential,
      hd: ALLOWED_DOMAIN,
      auto_select: true,
      cancel_on_tap_outside: false,
      ux_mode: "popup",
    });

    const btn = document.getElementById("gis-btn");
    if (btn) {
      btn.innerHTML = "";
      window.google.accounts.id.renderButton(btn, {
        theme: "outline",
        size: "large",
        text: "signin_with",
        shape: "rectangular",
        logo_alignment: "left",
        width: 300,
      });
    }
    try {
      window.google.accounts.id.prompt();
    } catch {}
  }, [scriptLoaded, clientId, auth, handleCredential]);

  const signOut = () => {
    localStorage.removeItem(STORAGE_KEY);
    setAuth(null);
    setError(null);
    fetch("/api/auth", { method: "DELETE" }).catch(() => {});
    try {
      window.google?.accounts?.id?.disableAutoSelect();
    } catch {}
  };

  if (!ready) return null;

  if (auth) {
    return (
      <>
        <div className="account-bar">
          {auth.picture ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={auth.picture} alt="" referrerPolicy="no-referrer" className="account-avatar" />
          ) : (
            <div className="account-avatar-fallback">{auth.name.charAt(0)}</div>
          )}
          <span className="account-email">{auth.email}</span>
          <button type="button" onClick={signOut} className="account-signout" title="登出">
            登出
          </button>
        </div>
        {children}
      </>
    );
  }

  return (
    <main className="auth-page">
      <section className="auth-visual-pane" aria-label="系統簡介">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/auth-visual.jpg" alt="" className="auth-visual-bg" />
        <div className="auth-visual-scrim" aria-hidden="true" />
        <div className="auth-visual-top">
          <div className="auth-visual-brand">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="中華基督教會基慈小學校徽" />
            <span className="auth-visual-school">中華基督教會基慈小學</span>
          </div>
          <h2>數學表現分析系統</h2>
          <p>識別老師紅筆批改與學生錯因，整合班級與全級數據，支援精準補救教學。</p>
        </div>
      </section>

      <section className="auth-form-pane">
        <div className="auth-form-card">
          <div className="auth-form-header">
            <h1>教師帳號登入</h1>
          </div>
          <div className="auth-form-body">
            <p className="auth-form-desc">
              請使用 <span className="auth-domain">@{ALLOWED_DOMAIN}</span> 學校 Google 帳號進入批改與分析工作台。
            </p>

            {!clientId ? (
              <div className="error-box">
                尚未設定 <code>NEXT_PUBLIC_GOOGLE_CLIENT_ID</code>，請於環境變數補齊後重新部署。
              </div>
            ) : (
              <div style={{ display: "flex", justifyContent: "center" }}>
                <div id="gis-btn" />
              </div>
            )}

            {error && (
              <div className="warn-box" style={{ marginTop: 18 }}>
                <div>{error}</div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ marginTop: 10 }}
                  onClick={() => {
                    setError(null);
                    try {
                      window.google?.accounts?.id?.disableAutoSelect();
                    } catch {}
                  }}
                >
                  重新嘗試登入
                </button>
              </div>
            )}

            <div className="auth-divider" />
            <p className="auth-footnote">
              登入後 30 日內免重新驗證。系統只讀取教師姓名與學校電郵，不會修改任何 Google 帳號資料。
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
