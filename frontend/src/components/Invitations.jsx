import { useEffect, useRef, useState } from "react";
import { UserPlus, X } from "lucide-react";
import "./invitations.css";

const base = (import.meta.env.VITE_API_BASE || "http://localhost:8000").replace(/\/+$/, "");

async function request(path, email) {
  const response = await fetch(base + "/auth/" + path, {
    method: email ? "POST" : "GET",
    headers: { Authorization: "Bearer " + localStorage.getItem("ikb-token"), "Content-Type": "application/json" },
    body: email ? JSON.stringify({ email }) : undefined,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Check the email and try again.");
  return data;
}

export default function Invitations({ industryName }) {
  const dialog = useRef(null);
  const [owner, setOwner] = useState(false);
  const [list, setList] = useState(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    let active = true;
    request("me").then(user => { if (active) setOwner(user.role === "owner"); }).catch(() => {});
    return () => { active = false; };
  }, []);

  async function update(address, revoke = false) {
    setBusy(true);
    setStatus("");
    try {
      if (address) {
        const result = await request(revoke ? "invitations/revoke" : "invitations", address);
        setStatus(result.message);
        if (!revoke) setEmail("");
      }
      setList(await request("invitations"));
    } catch (error) {
      setStatus(error.message);
    } finally {
      setBusy(false);
    }
  }

  if (!owner) return null;
  return <>
    <button className="theme-toggle" onClick={() => { dialog.current.showModal(); if (!busy) update(); }}>
      <UserPlus size={16}/> Invite members
    </button>
    <dialog className="invites" ref={dialog} aria-labelledby="invite-title">
      <button className="invite-close" aria-label="Close" onClick={() => dialog.current.close()}><X size={18}/></button>
      <h2 id="invite-title">Invite members</h2>
      <p>Invite a new account to {industryName}. Links expire after 24 hours.</p>
      {list?.sandbox && <p className="invite-warning">Resend test mode only delivers to the Resend account email.</p>}
      <form onSubmit={e => { e.preventDefault(); update(email.trim()); }}>
        <input type="email" required aria-label="Member email" placeholder="Member email" value={email}
          onChange={e => setEmail(e.target.value)} disabled={busy}/>
        <button disabled={busy}>Send invite</button>
      </form>
      <p role="status">{busy ? "Working…" : status}</p>
      <strong>Pending invitations</strong>
      {list?.pending.length === 0 && <p>No pending invitations.</p>}
      {list?.pending.map(item => <div className="invite-row" key={item.email}>
        <div>{item.email}<small>Expires {new Date(item.expires * 1000).toLocaleString()}</small></div>
        <button disabled={busy} onClick={() => update(item.email)}>Resend</button>
        <button disabled={busy} onClick={() => update(item.email, true)}>Revoke</button>
      </div>)}
    </dialog>
  </>;
}
