import type { AppView, ChatSession, NavigateView } from "../types";
import { useState } from "react";
import { Activity, ScanSearch, ShieldCheck, NotebookText, LayoutDashboard, Cog, Boxes, MessagesSquare, Network, Files, TriangleAlert, Sun, Moon, LogOut, Menu, X } from "lucide-react";
import Invitations from "./Invitations";
import Truncate from "./Truncate";

export default function Sidebar({
  view, setView, theme, toggleTheme, backendOnline, flagCount,
  sessions, activeSessionId, onNewChat, onSwitchSession, onDeleteSession,
  industryName, onLogout,
}: {
  view: AppView; setView: NavigateView; theme: string; toggleTheme: () => void;
  backendOnline: boolean | null; flagCount: number; sessions: ChatSession[];
  activeSessionId: string | null; onNewChat: () => void; onSwitchSession: (id: string) => void;
  onDeleteSession: (id: string) => void; industryName: string; onLogout: () => void;
}) {
  const [open, setOpen] = useState(false);
  const navItems = [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "assets", label: "Asset intelligence", icon: Cog },
    { id: "chat", label: "Copilot", icon: MessagesSquare },
    { id: "graph", label: "Knowledge graph", icon: Network },
    { id: "documents", label: "Documents", icon: Files },
    { id: "maintenance", label: "Maintenance", icon: Activity },
    { id: "analysis", label: "Root cause analysis", icon: ScanSearch },
    { id: "compliance", label: "Compliance center", icon: ShieldCheck },
    { id: "lessons", label: "Lessons learned", icon: NotebookText },
    { id: "flagged", label: "Equipment alerts", icon: TriangleAlert },
  ] as const;

  return <>
    <button className="nav-trigger" aria-expanded={open} aria-label="Toggle navigation" onClick={() => setOpen(!open)}>
      {open ? <X size={20}/> : <Menu size={20}/>}
    </button>
    {open && <button className="nav-scrim" aria-label="Close navigation" onClick={() => setOpen(false)}/>}
    <aside className={open ? "sidebar expanded" : "sidebar"} onKeyDown={e => e.key === "Escape" && setOpen(false)}>
      <div className="sidebar-top">
        <div className="brand">
          <Boxes size={27}/>
          <div><strong>Industrial Nexus</strong><small>{industryName || "Workspace"}</small></div>
        </div>
      </div>

      <nav className="sidebar-nav">
        {navItems.map((item) => (
          <div key={item.id}>
          {item.id === "maintenance" && <small className="ops-label">Operations</small>}
          <button
            className={`nav-item ${view === item.id ? "active" : ""}`}
            onClick={() => { setView(item.id); setOpen(false); }}
          >
            <span className="nav-icon"><item.icon size={17}/></span>
            <span>{item.label}</span>
            {item.id === "flagged" && flagCount > 0 && (
              <span className="nav-badge">{flagCount}</span>
            )}
          </button></div>
        ))}
      </nav>

      {view === "chat" && (
        <div className="chat-sessions">
          <button className="new-chat-btn" onClick={() => { onNewChat(); setOpen(false); }}>
            <span className="new-chat-icon">+</span>
            <span>New Chat</span>
          </button>

          <small>Recent chats</small>
          <div className="session-list">
            {sessions.map((s) => (
              <div
                key={s.id}
                className={`session-item ${s.id === activeSessionId ? "active" : ""}`}
                onClick={() => { onSwitchSession(s.id); setOpen(false); }}
              >
                <Truncate text={s.title} maxLength={26} className="session-title" />
                <button
                  className="session-delete"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteSession(s.id);
                  }}
                  aria-label="Delete chat"
                  title="Delete chat"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="sidebar-bottom">
        <Invitations industryName={industryName} />
        <button className="theme-toggle" onClick={toggleTheme}>
          {theme === "light" ? <Moon size={16}/> : <Sun size={16}/>}
          <span>{theme === "light" ? "Dark mode" : "Light mode"}</span>
        </button>
        <button className="theme-toggle" onClick={onLogout}>
          <LogOut size={16}/>
          <span>Logout</span>
        </button>
        <div className="backend-status">
          <span className={`status-dot ${backendOnline === false ? "offline" : ""}`} />
          <span>{backendOnline == null ? "Connecting" : backendOnline ? "Connected" : "Offline"}</span>
        </div>
      </div>
    </aside>
  </>;
}