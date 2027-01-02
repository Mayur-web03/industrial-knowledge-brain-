import type { Profile } from "../types";
import { useEffect, useState } from "react";
import "../styles/auth.css";

import { API_BASE_URL, apiFetch, currentUser } from "../session";
const videoSrc = "/hero-video.mp4"; 

export default function AuthGate({ onAuthSuccess, onBack }: {onAuthSuccess: (user: Profile) => void; onBack: () => void}) {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const [token, setToken] = useState(() => params.get("invite") || params.get("reset"));
  const [mode, setMode] = useState<"signup" | "login" | "invite" | "reset" | "forgot">(() => params.get("invite") ? "invite" : token ? "reset" : new URLSearchParams(window.location.search).get("mode") === "signup" ? "signup" : "login");
  const [confirmation, setConfirmation] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (token) window.history.replaceState(window.history.state, "", window.location.pathname);
  }, [token]);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [industryName, setIndustryName] = useState("");
  const [industryCode, setIndustryCode] = useState("");

  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  function resetFields() {
    setPassword("");
    setConfirmation("");
    setToken(null);
    setNotice("");
    setError("");
  }

  function switchMode(next: typeof mode) {
    if (submitting) return;
    setMode(next);
    resetFields();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    if ((mode === "reset" || mode === "invite") && password !== confirmation) {
      setError("Passwords do not match");
      return;
    }
    if (["signup", "reset", "invite"].includes(mode) && new TextEncoder().encode(password).length > 72) {
      setError("Password must fit within 72 UTF-8 bytes");
      return;
    }
    setSubmitting(true);

    try {
      const endpoint = { signup: "/auth/signup", login: "/auth/login",
        invite: "/auth/invitations/accept", forgot: "/auth/forgot-password", reset: "/auth/reset-password" }[mode];
      const body = {
        signup: { email, password, industry_name: industryName, industry_code: industryCode },
        login: { email, password },
        invite: { token, email, password },
        forgot: { email },
        reset: { token, password },
      }[mode];

      const res = await apiFetch(API_BASE_URL + endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Check the form fields and try again");

      if (["forgot", "reset", "invite"].includes(mode)) {
        resetFields();
        setMode("login");
        setNotice(data.message);
        return;
      }
      const user = await currentUser(AbortSignal.timeout(15000));
      if (!user || user.user_id !== data.user_id) {
        throw new Error("Session cookie unavailable. Check browser cookies and try signing in again.");
      }
      onAuthSuccess(user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  const titles = { invite: "Join workspace", login: "Sign In", signup: "Create Account", forgot: "Forgot password?", reset: "Reset password" };
  const subs = {
    invite: "Enter the email that received the invitation and choose a new password.",
    forgot: "Enter your account email to request a reset link.",
    reset: "Choose a new password. All devices will be signed out.",
    login: "Access your industry's knowledge brain",
    signup: "Register your industry to get started",
  };
  const buttonLabels = { invite: "Accept invitation", login: "Sign In", signup: "Sign Up", forgot: "Send reset link", reset: "Change password" };

  return (
    <div className="auth-wrap">
      {/* Same video background as homepage, so it feels continuous */}
      <div className="auth-video-bg">
        <video autoPlay muted loop playsInline className="auth-video">
          <source src={videoSrc} type="video/mp4" />
        </video>
        <div className="auth-video-overlay" />
      </div>

      {onBack && (
        <button className="auth-back-btn" onClick={onBack}>
          ← Back to home
        </button>
      )}

      <div className="auth-card auth-card-enter">
        <div className="auth-logo">
          <svg width="26" height="26" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <linearGradient id="nexusAuthGradient" x1="2" y1="2" x2="30" y2="30" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#FF6A1A" />
                <stop offset="100%" stopColor="#34C3D9" />
              </linearGradient>
            </defs>
            <line x1="16" y1="16" x2="6" y2="7" stroke="url(#nexusAuthGradient)" strokeWidth="1.6" strokeLinecap="round" />
            <line x1="16" y1="16" x2="26" y2="7" stroke="url(#nexusAuthGradient)" strokeWidth="1.6" strokeLinecap="round" />
            <line x1="16" y1="16" x2="6" y2="25" stroke="url(#nexusAuthGradient)" strokeWidth="1.6" strokeLinecap="round" />
            <line x1="16" y1="16" x2="26" y2="25" stroke="url(#nexusAuthGradient)" strokeWidth="1.6" strokeLinecap="round" />
            <circle cx="16" cy="16" r="5.5" fill="url(#nexusAuthGradient)" />
            <circle cx="6" cy="7" r="2.6" fill="#FF6A1A" />
            <circle cx="26" cy="7" r="2.6" fill="#34C3D9" />
            <circle cx="6" cy="25" r="2.6" fill="#34C3D9" />
            <circle cx="26" cy="25" r="2.6" fill="#FF6A1A" />
          </svg>
          <span>Industrial Nexus</span>
        </div>

        <h2 key={titles[mode]} className="auth-title-animate">{titles[mode]}</h2>
        <p className="sub">{subs[mode]}</p>

        {notice && <p role="status" className="sub">{notice}</p>}
        {error && <div className="auth-error auth-shake">{error}</div>}

        <form onSubmit={handleSubmit}>
          {mode === "signup" && (
            <div className="signup-fields">
              <input
                type="text"
                placeholder="Industry Name (e.g. Reliance Refinery)"
                value={industryName}
                onChange={(e) => setIndustryName(e.target.value)}
                required
              />
              <input
                type="text"
                placeholder="New workspace code (e.g. PLANT42)"
                value={industryCode}
                onChange={(e) => setIndustryCode(e.target.value)}
                required
              />
            </div>
          )}

          {mode !== "reset" && <input
            type="email"
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />}

          {mode !== "forgot" && <input
            type="password"
            autoComplete={mode !== "login" ? "new-password" : "current-password"}
            minLength={mode !== "login" ? 12 : undefined}
            placeholder={mode !== "login" ? "Password (12+ characters)" : "Password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />}
          {(mode === "reset" || mode === "invite") && <input type="password" autoComplete="new-password"
            placeholder="Confirm new password" value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)} required />}

          <button type="submit" disabled={submitting}>
            {submitting ? "Please wait..." : buttonLabels[mode]}
          </button>
        </form>

        {mode !== "signup" && (
          <div className="auth-forgot-link">
            <button type="button" disabled={submitting}
              onClick={() => switchMode(mode === "login" ? "forgot" : "login")}>
              {mode === "login" ? "Forgot password?" : "Back to sign in"}
            </button>
            {mode === "reset" && <button type="button" disabled={submitting}
              onClick={() => switchMode("forgot")}>Request a new link</button>}
          </div>
        )}
        <div className="auth-toggle">
          {mode === "signup" && (
            <span>Already have an account? <a onClick={() => switchMode("login")}>Sign In</a></span>
          )}
          {mode === "login" && (
            <span>Don't have an account? <a onClick={() => switchMode("signup")}>Sign up</a></span>
          )}
        </div>
      </div>
    </div>
  );
}
