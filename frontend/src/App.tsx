import type { AppView, WorkspaceView, Profile, RiskFlag, FlagResponse, ChatMessage, ChatDraft, LessonFocus } from "./types";
import { useEffect, useRef, useState, useCallback } from "react";
import { BrowserRouter, Routes, Route, Navigate, useNavigate } from "react-router-dom";
import { streamBrain, checkHealth, fetchFlags } from "./api";
import { currentUser, logoutUser } from "./session";
import {
  setChatScope,
  loadSessions,
  saveSessions,
  loadActiveSessionId,
  saveActiveSessionId,
  createSession,
  deriveTitle,
} from "./utils/chatStorage";
import Sidebar from "./components/Sidebar";
import ChatView from "./components/ChatView";
import Workspace from "./components/Workspace";
import "./styles/workspace.css";
import GraphView from "./components/GraphView";
import FlaggedView from "./components/FlaggedView";
import AuthGate from "./components/AuthGate";
import Home from "./components/Home";

const WORKSPACE_VIEWS: readonly AppView[] = ["overview","documents","assets","maintenance","analysis","compliance","lessons"];
const FLAGS_DISMISSED_KEY = "ikb-flags-dismissed-ids";

function flagKey(f: RiskFlag) {
  return `${f.equipment}|${f.related_incident}`;
}

function MainApp({ industryName, onLogout }: { industryName: string; onLogout: () => void }) {
  const [view, changeView] = useState<AppView>("overview");
  const [focus, setFocus] = useState<string | LessonFocus>("");
  function setView(next: AppView, id: string | LessonFocus = "") {
    changeView(next);
    setFocus(id);
    if (next === "chat" && id) {
      handleNewChat();
      setInput(id as string);
    }
  }
  const [theme, setTheme] = useState(() => localStorage.getItem("ikb-theme") || "dark");

  const [sessions, setSessions] = useState(() => {
    const loaded = loadSessions();
    return loaded.length > 0 ? loaded : [createSession()];
  });
  const [activeSessionId, setActiveSessionId] = useState(() => {
    const saved = loadActiveSessionId();
    const loaded = loadSessions();
    if (saved && loaded.some((s) => s.id === saved)) return saved;
    return loaded.length > 0 ? loaded[0].id : null;
  });

  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [backendOnline, setBackendOnline] = useState<boolean | null>(null);
  const [flags, setFlags] = useState<RiskFlag[]>([]);
  const [flagsExpanded, setFlagsExpanded] = useState(false);

  const [dismissedIds, setDismissedIds] = useState(() => {
    try {
      return new Set<string>(JSON.parse(sessionStorage.getItem(FLAGS_DISMISSED_KEY) || "[]"));
    } catch {
      return new Set<string>();
    }
  });

  const streamRef = useRef<HTMLDivElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [draft, setDraft] = useState<ChatDraft | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  useEffect(() => {
    if (sessions.length === 0) {
      const fresh = createSession();
      setSessions([fresh]);
      setActiveSessionId(fresh.id);
      return;
    }
    if (!activeSessionId || !sessions.some((s) => s.id === activeSessionId)) {
      setActiveSessionId(sessions[0].id);
    }
  }, [sessions, activeSessionId]);

  useEffect(() => {
    saveSessions(sessions);
  }, [sessions]);

  useEffect(() => {
    if (activeSessionId) saveActiveSessionId(activeSessionId);
  }, [activeSessionId]);

  const activeSession = sessions.find((s) => s.id === activeSessionId) || null;
  const messages = activeSession ? activeSession.messages : [];

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("ikb-theme", theme);
  }, [theme]);

  const updateFlagsSafely = useCallback((rawFlags: FlagResponse) => {
    const targetFlags = rawFlags?.flags || rawFlags || [];
    if (Array.isArray(targetFlags)) {
      const cleaned = targetFlags.map((f) => ({
        ...f,
        shared_context: Array.isArray(f.shared_context)
          ? f.shared_context
          : f.shared_context
          ? [f.shared_context]
          : [],
      }));
      setFlags(cleaned);
    } else {
      setFlags([]);
    }
  }, []);

  useEffect(() => {
    checkHealth()
      .then(() => setBackendOnline(true))
      .catch(() => setBackendOnline(false));

    if (WORKSPACE_VIEWS.includes(view)) return;
    fetchFlags()
      .then(updateFlagsSafely)
      .catch((err) => {
        if ((err as Error).message?.includes("401")) onLogout();
        setFlags([]);
      });
  }, [updateFlagsSafely, onLogout, view]);

  useEffect(() => {
    if (streamRef.current) {
      streamRef.current.scrollTop = streamRef.current.scrollHeight;
    }
  }, [messages, loading, draft]);

  const appendMessageToSession = useCallback((sessionId: string, message: ChatMessage) => {
    setSessions((prev) =>
      prev.map((s) => {
        if (s.id !== sessionId) return s;
        const updatedMessages = [...s.messages, message];
        const title =
          s.title === "New Chat" && message.role === "user"
            ? deriveTitle(message.text)
            : s.title;
        return { ...s, messages: updatedMessages, title, updatedAt: Date.now() };
      })
    );
  }, []);

  const handleSend = useCallback(
    async (query: string) => {
      if (!query.trim() || pending.current || !activeSessionId) return;
      const sessionId = activeSessionId;

      appendMessageToSession(sessionId, { role: "user", text: query });
      setInput("");
      setLoading(true);

      try {
        const controller = new AbortController();
        pending.current = controller;
        setDraft({ sessionId, text: "" });
        const data = await streamBrain(query, messages, controller.signal, (event) => {
          setDraft((last) => ({
            sessionId, text: (last?.text || "") + (event.text || ""),
            checking: event.type === "checking",
          }));
        });
        appendMessageToSession(sessionId, {
          role: "assistant",
          text: data.answer,
          sources: data.sources,
          citations: data.citations,
          confidence: data.confidence,
          confidenceReason: data.confidence_reason,
          compliance_gaps: data.compliance_gaps,
        });
        setBackendOnline(true);

      } catch (err) {
        appendMessageToSession(sessionId, {
          role: "assistant", error: true,
          text: (err as Error).name === "AbortError" ? "Response stopped." : (err as Error).message,
        });
      } finally {
        pending.current = null;
        setDraft(null);
        setLoading(false);
      }
    },
    [messages, activeSessionId, appendMessageToSession]
  );

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    handleSend(input);
  }

  function toggleTheme() {
    setTheme((t) => (t === "light" ? "dark" : "light"));
  }

  function handleNewChat() {
    const fresh = createSession();
    setSessions((prev) => [fresh, ...prev]);
    setActiveSessionId(fresh.id);
    setInput("");
    changeView("chat");
  }

  function handleSwitchSession(id: string) {
    setActiveSessionId(id);
    setInput("");
    changeView("chat");
  }

  function handleDeleteSession(id: string) {
    if (draft?.sessionId === id) pending.current?.abort();
    setSessions((prev) => {
      const remaining = prev.filter((s) => s.id !== id);
      if (remaining.length === 0) {
        const fresh = createSession();
        setActiveSessionId(fresh.id);
        return [fresh];
      }
      if (id === activeSessionId) {
        setActiveSessionId(remaining[0].id);
      }
      return remaining;
    });
  }

  function handleDismissFlags() {
    const ids = new Set(flags.map(flagKey));
    setDismissedIds(ids);
    try {
      sessionStorage.setItem(FLAGS_DISMISSED_KEY, JSON.stringify([...ids]));
    } catch {
      // non-fatal
    }
  }

  const visibleFlags = flags.filter((f) => !dismissedIds.has(flagKey(f)));

  return (
    <div className="app">
      <Sidebar
        view={view}
        setView={setView}
        theme={theme}
        toggleTheme={toggleTheme}
        backendOnline={backendOnline}
        flagCount={flags.length}
        sessions={sessions}
        activeSessionId={activeSessionId}
        onNewChat={handleNewChat}
        onSwitchSession={handleSwitchSession}
        onDeleteSession={handleDeleteSession}
        industryName={industryName}
        onLogout={onLogout}
      />

      <main className="main-content">
        {view === "chat" && (
          <ChatView
            messages={messages}
            input={input}
            setInput={setInput}
            loading={loading}
            draft={draft?.sessionId === activeSessionId ? draft : null}
            onStop={() => pending.current?.abort()}
            flags={visibleFlags}
            flagsExpanded={flagsExpanded}
            setFlagsExpanded={setFlagsExpanded}
            onDismissFlags={handleDismissFlags}
            streamRef={streamRef}
            handleSend={handleSend}
            handleSubmit={handleSubmit}
            setView={setView}
            sessionTitle={activeSession?.title}
          />
        )}
        {WORKSPACE_VIEWS.includes(view) &&
          <Workspace key={view} view={view as WorkspaceView} focus={focus} go={setView} updateFlags={updateFlagsSafely} industryName={industryName}/>}
        {view === "graph" && <GraphView focus={focus as string} go={setView} />}
        {view === "flagged" && <FlaggedView flags={flags} />}
      </main>
    </div>
  );
}

function WorkspaceRoute() {
  const navigate = useNavigate();
  const [user, setUser] = useState<Profile | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = (event: StorageEvent | PageTransitionEvent) => {
      if ((event as StorageEvent).key === "ikb-session-change" || (event as PageTransitionEvent).persisted) window.location.reload();
    };
    window.addEventListener("storage", refresh);
    window.addEventListener("pageshow", refresh);
    currentUser(AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]))
      .then(profile => {
        if (controller.signal.aborted) return;
        if (profile) setChatScope(profile.email);
        setUser(profile);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      window.removeEventListener("storage", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await logoutUser();
      localStorage.setItem("ikb-session-change", String(Date.now()));
      navigate("/", { replace: true });
    } catch {
      window.alert("Sign-out was not confirmed. Please reconnect and retry.");
    }
  }, [navigate]);

  if (failed) return <button onClick={() => window.location.reload()}>Session check failed. Retry</button>;
  if (user === undefined) return <p role="status">Checking your session...</p>;
  if (!user) return <Navigate to="/auth" replace />;
  return <MainApp industryName={user.industry_name} onLogout={handleLogout} />;
}

function AppRoutes() {
  const navigate = useNavigate();
  function handleAuthSuccess() {
    localStorage.setItem("ikb-session-change", String(Date.now()));
    navigate("/chat", { replace: true });
  }

  return (
    <Routes>
      <Route path="/" element={<Home onLogin={() => navigate("/auth")} onGetStarted={() => navigate("/auth?mode=signup")} />} />
      <Route
        path="/auth"
        element={
          <AuthGate onAuthSuccess={handleAuthSuccess} onBack={() => navigate("/")} />
        }
      />
      <Route path="/chat" element={<WorkspaceRoute />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}
