import { Files, Network, Search, Wrench, TriangleAlert, ClipboardCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import "../styles/home.css";

export default function Home({ onLogin, onGetStarted }: {onLogin: () => void; onGetStarted: () => void}) {
  const videoSrc = "/hero-video.mp4";

  const [navScrolled, setNavScrolled] = useState(false);
  const [activeSection, setActiveSection] = useState("");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [scrollProgress, setScrollProgress] = useState(0);

  // ---- Navbar shrink + active-section scroll-spy + progress + back-to-top ----
  useEffect(() => {
    const sectionIds = ["features", "security", "pricing", "faq"];

    function handleScroll() {
      setNavScrolled(window.scrollY > 40);
      setShowScrollTop(window.scrollY > 480);

      const docHeight = document.documentElement.scrollHeight - window.innerHeight;
      const progress = docHeight > 0 ? (window.scrollY / docHeight) * 100 : 0;
      setScrollProgress(progress);

      let current = "";
      for (const id of sectionIds) {
        const el = document.getElementById(id);
        if (el) {
          const rect = el.getBoundingClientRect();
          if (rect.top <= 120 && rect.bottom >= 120) {
            current = id;
          }
        }
      }
      setActiveSection(current);
    }

    window.addEventListener("scroll", handleScroll, { passive: true });
    handleScroll();
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  // ---- Lock body scroll when mobile menu is open ----
  useEffect(() => {
    document.body.style.overflow = mobileMenuOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [mobileMenuOpen]);

  // ---- Core smooth-scroll-to-id function (reliable, used everywhere) ----
  function scrollToSection(id: string) {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  // ---- Nav link click handler (Features / Pricing / FAQ / Contact — all use this) ----
  function handleNavClick(e: React.MouseEvent, id: string) {
    e.preventDefault();
    scrollToSection(id);
    setMobileMenuOpen(false);
  }

  // ---- Logo click -> scroll to top ----
  function handleLogoClick() {
    window.scrollTo({ top: 0, behavior: "smooth" });
    setMobileMenuOpen(false);
  }

  // ---- How it works -> scroll to Features section ----
  function showWorkflow() {
    scrollToSection("features");
  }

  // ---- Back to top button ----
  function handleScrollTop() {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ---- Scroll-Reveal Logic ----
  const revealRefs = useRef<HTMLElement[]>([]);
  revealRefs.current = [];

  function addRevealRef(el: HTMLElement | null) {
    if (el && !revealRefs.current.includes(el)) revealRefs.current.push(el);
  }

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -60px 0px" }
    );
    revealRefs.current.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  // ---- FAQ State & Data ----
  const [openFaq, setOpenFaq] = useState<number | null>(null);
  const features: [import('lucide-react').LucideIcon, string, string][] = [
    [Files, "Document library", "Upload PDF, DOCX and TXT files. Track processing and open the original records for review."],
    [Network, "Asset connections", "Explore the knowledge graph to see which equipment, procedures and incidents appear together."],
    [Search, "Questions and sources", "Ask about a specific asset in plain English. Follow citations to check the evidence behind an answer."],
    [Wrench, "Maintenance history", "Review work recorded for an asset and look for recurring issues across reports."],
    [TriangleAlert, "Risk and lessons", "Investigate flags linked to past incidents and review lessons from earlier failures."],
    [ClipboardCheck, "Compliance review", "Compare procedure requirements with available inspection records. Follow up on missing evidence."],
  ];
  const faqs = [
    { q: "How do I get started?", a: "Create a workspace with your email, password, industry name and a unique code. If a colleague invited you, use the invitation link to join their workspace." },
    { q: "Which documents can I upload?", a: "Use PDF, DOCX or TXT files. Start with a manual and a recent service report that refer to the same equipment tag." },
    { q: "What does a risk flag mean?", a: "A flag points to a connection worth investigating. Check the original report and current plant conditions with your team before drawing conclusions." },
    { q: "Does missing evidence mean an inspection was missed?", a: "The record may be missing from the workspace or use a different asset tag. Check your inspection register and add any missing reports." },
    { q: "How do I reset my password?", a: "Select Forgot password on the sign-in screen and enter your account email. If reset email is configured, follow the link to choose a new password." },
  ];

  return (
    <div className="home">
      <div className="home-frame-rail home-frame-rail-left" />
      <div className="home-frame-rail home-frame-rail-right" />

      {/* ===== Nav ===== */}
      <nav className={`home-nav ${navScrolled ? "scrolled" : ""}`}>
        <div className="home-scroll-progress" style={{ width: `${scrollProgress}%` }} />

        <button
          className="home-logo home-logo-btn"
          onClick={handleLogoClick}
          aria-label="Scroll to top"
        >
          <svg width="30" height="30" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <linearGradient id="homeNavGradient" x1="2" y1="2" x2="30" y2="30" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#FF6A1A" />
                <stop offset="100%" stopColor="#34C3D9" />
              </linearGradient>
            </defs>
            <line x1="16" y1="16" x2="6" y2="7" stroke="url(#homeNavGradient)" strokeWidth="1.6" strokeLinecap="round" />
            <line x1="16" y1="16" x2="26" y2="7" stroke="url(#homeNavGradient)" strokeWidth="1.6" strokeLinecap="round" />
            <line x1="16" y1="16" x2="6" y2="25" stroke="url(#homeNavGradient)" strokeWidth="1.6" strokeLinecap="round" />
            <line x1="16" y1="16" x2="26" y2="25" stroke="url(#homeNavGradient)" strokeWidth="1.6" strokeLinecap="round" />
            <circle cx="16" cy="16" r="5.5" fill="url(#homeNavGradient)" />
            <circle cx="6" cy="7" r="2.6" fill="#FF6A1A" />
            <circle cx="26" cy="7" r="2.6" fill="#34C3D9" />
            <circle cx="6" cy="25" r="2.6" fill="#34C3D9" />
            <circle cx="26" cy="25" r="2.6" fill="#FF6A1A" />
          </svg>
          <span>Industrial Nexus</span>
        </button>

        <div className="home-nav-links">
          <a href="#features" onClick={(e) => handleNavClick(e, "features")} className={activeSection === "features" ? "nav-active" : ""}>Features</a>
          <a href="#pricing" onClick={(e) => handleNavClick(e, "pricing")} className={activeSection === "pricing" ? "nav-active" : ""}>Pricing</a>
          <a href="#faq" onClick={(e) => handleNavClick(e, "faq")} className={activeSection === "faq" ? "nav-active" : ""}>FAQ</a>
          <a href="#security" onClick={(e) => handleNavClick(e, "security")} className={activeSection === "security" ? "nav-active" : ""}>Security</a>
        </div>

        <div className="home-nav-actions">
          <button className="btn-ghost" onClick={onLogin}>Login</button>
          <button className="btn-primary" onClick={onGetStarted}>Get Started</button>
        </div>

        {/* ---- Hamburger (mobile only) ---- */}
        <button
          className={`home-hamburger ${mobileMenuOpen ? "open" : ""}`}
          onClick={() => setMobileMenuOpen((v) => !v)}
          aria-label="Toggle menu"
          aria-expanded={mobileMenuOpen}
        >
          <span></span>
          <span></span>
          <span></span>
        </button>
      </nav>

      <div className="home-hazard-rule" />

      {/* ---- Mobile menu overlay ---- */}
      <div className={`home-mobile-menu ${mobileMenuOpen ? "open" : ""}`}>
        <a href="#features" onClick={(e) => handleNavClick(e, "features")} className={activeSection === "features" ? "nav-active" : ""}>Features</a>
        <a href="#pricing" onClick={(e) => handleNavClick(e, "pricing")} className={activeSection === "pricing" ? "nav-active" : ""}>Pricing</a>
        <a href="#faq" onClick={(e) => handleNavClick(e, "faq")} className={activeSection === "faq" ? "nav-active" : ""}>FAQ</a>
        <a href="#security" onClick={(e) => handleNavClick(e, "security")} className={activeSection === "security" ? "nav-active" : ""}>Security</a>
        <div className="home-mobile-menu-actions">
          <button className="btn-ghost" onClick={() => { setMobileMenuOpen(false); onLogin(); }}>Login</button>
          <button className="btn-primary" onClick={() => { setMobileMenuOpen(false); onGetStarted(); }}>Get Started</button>
        </div>
      </div>
      {mobileMenuOpen && <div className="home-mobile-backdrop" onClick={() => setMobileMenuOpen(false)} />}

      {/* ===== Hero ===== */}
      <section className="home-hero">
        <div className="home-hero-video-wrap">
          <div className="home-hero-overlay" />
          <video autoPlay muted loop playsInline className="home-hero-video">
            <source src={videoSrc} type="video/mp4" />
          </video>
        </div>

        <div className="home-hero-glow home-hero-glow-1" />
        <div className="home-hero-glow home-hero-glow-2" />

        <div className="hero-corner hero-corner-tl" />
        <div className="hero-corner hero-corner-tr" />
        <div className="hero-corner hero-corner-bl" />
        <div className="hero-corner hero-corner-br" />
        <div className="hero-scanline" />

        <div className="hero-hud hero-hud-left">
          <span className="hero-hud-dot" />
          <span>PLANT RECORDS</span>
        </div>
        <div className="hero-hud hero-hud-right">
          <span className="hero-hud-dot" />
          <span>EVIDENCE REVIEW</span>
        </div>

        <div className="home-hero-content">
          <span className="home-hero-badge">For maintenance and reliability teams</span>
          <h1 className="home-hero-title">
            Find the history behind <span className="home-hero-title-accent">every asset</span>
          </h1>
          <p className="home-hero-sub">
            Search manuals, maintenance logs and incident reports together. Ask a question about a pump or valve, then check the source before planning work.
          </p>

          <div className="home-hero-actions">
            <button className="btn-primary btn-lg" onClick={onGetStarted}>
              Create workspace
            </button>
            <button className="btn-glass btn-lg" onClick={showWorkflow}>
              <span className="btn-play-icon">↓</span> How it works
            </button>
          </div>
        </div>

        <button
          className="hero-scroll-cue"
          onClick={() => scrollToSection("features")}
          aria-label="Scroll to features"
        >
          <span className="hero-scroll-cue-mouse"><span></span></span>
        </button>
      </section>

      {/* ===== Ticker strip ===== */}
      <div className="home-ticker">
        <div className="home-ticker-track">
          {Array(2).fill([
            "PUMP-101", "BOILER-3", "VALVE-22", "COMPRESSOR-B", "OISD-105",
            "PUMP-104", "SP-45", "COOLING-TOWER-1", "TURBINE-A", "RELIEF-VALVE-9",
          ]).flat().map((tag, i) => (
            <span className="home-ticker-item" key={i}>
              <span className="home-ticker-dot" />
              {tag}
            </span>
          ))}
        </div>
      </div>

      {/* ===== Features ===== */}
      <section id="features" className="home-features" ref={addRevealRef}>
        <span className="home-section-watermark">01</span>
        <span className="home-section-eyebrow">// Capabilities</span>
        <h2 className="home-section-title">From plant records to a maintenance review</h2>
        <p className="home-section-sub">Follow one equipment tag across documents, work history and incident reports.</p>
        <div className="home-example">
          <strong>Example · PUMP-104</strong>
          <ol>
            <li>Upload the pump manual and two service reports.</li>
            <li>Ask “When did the team last report vibration on PUMP-104?”</li>
            <li>Open the cited report and compare its findings with the maintenance history.</li>
          </ol>
        </div>
        <div className="home-features-grid">
          {features.map(([Icon, title, description]) => (
            <article className="home-feature-card" key={title}>
              <Icon size={26} color="#34c3d9" aria-hidden="true" />
              <h3>{title}</h3>
              <p>{description}</p>
            </article>
          ))}
        </div>
      </section>

      <section id="security" className="home-security">
        <span className="home-section-eyebrow">// Account security</span>
        <h2 className="home-section-title">How sign-in works</h2>
        <dl>
          <dt>Passwords</dt>
          <dd>Choose at least 12 characters, up to 72 UTF-8 bytes. The server stores a salted bcrypt hash and checks your password against it when you sign in.</dd>
          <dt>Browser sessions</dt>
          <dd>Your browser keeps a Secure, HttpOnly sign-in cookie for up to eight hours. Chat history stays on this device after sign-out. Sign out when you finish on a shared device.</dd>
          <dt>Team access</dt>
          <dd>Workspace owners can invite colleagues by email. Each member signs in with their own account.</dd>
        </dl>
      </section>

      {/* ===== Pricing ===== */}
      <section id="pricing" className="home-pricing" ref={addRevealRef}>
        <span className="home-section-watermark">02</span>
        <span className="home-section-eyebrow">// Pricing</span>
        <h2 className="home-section-title">Sized for your plant</h2>
        <p className="home-section-sub">Start on one unit, scale to the whole facility.</p>

        <div className="home-pricing-grid">
          <div className="pricing-card">
            <div className="pricing-tier">Pilot</div>
            <div className="pricing-price">Free<span>/team</span></div>
            <p className="pricing-desc">Test the knowledge graph on one industry workspace.</p>
            <ul className="pricing-features">
              <li>Up to 25 documents</li>
              <li>Grounded chat + citations</li>
              <li>Risk flagging</li>
              <li>1 industry workspace</li>
            </ul>
            <button className="btn-glass pricing-btn" onClick={onGetStarted}>Get Started</button>
          </div>

          <div className="pricing-card pricing-card-featured hazard-corner">
            <div className="pricing-tier">Operations</div>
            <div className="pricing-price">₹24,999<span>/month</span></div>
            <p className="pricing-desc">For a single plant running full-time on the graph.</p>
            <ul className="pricing-features">
              <li>Unlimited documents</li>
              <li>Cascading risk simulator</li>
              <li>Compliance gap detection</li>
              <li>Priority support</li>
            </ul>
            <button className="btn-primary pricing-btn" onClick={onGetStarted}>Get Started</button>
          </div>

          <div className="pricing-card">
            <div className="pricing-tier">Enterprise</div>
            <div className="pricing-price">Custom</div>
            <p className="pricing-desc">Multi-site rollouts with dedicated onboarding.</p>
            <ul className="pricing-features">
              <li>Multiple industry workspaces</li>
              <li>SSO &amp; access controls</li>
              <li>On-prem / private deployment</li>
              <li>Dedicated success manager</li>
            </ul>
            <button className="btn-glass pricing-btn" onClick={onGetStarted}>Create workspace</button>
          </div>
        </div>
      </section>

      {/* ===== FAQ ===== */}
      <section id="faq" className="home-faq" ref={addRevealRef}>
        <span className="home-section-watermark">03</span>
        <span className="home-section-eyebrow">// Reference</span>
        <h2 className="home-section-title">Frequently asked questions</h2>
        <p className="home-section-sub">Everything you need to know before getting started.</p>
        <div className="home-faq-list">
          {faqs.map((item, i) => (
            <div key={i} className={`home-faq-item ${openFaq === i ? "open" : ""}`}>
              <button aria-expanded={openFaq === i} className="home-faq-question" onClick={() => setOpenFaq(openFaq === i ? null : i)}>
                <span>{item.q}</span>
                <span className="home-faq-icon">{openFaq === i ? "−" : "+"}</span>
              </button>
              <div className="home-faq-answer">
                <p>{item.a}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ===== CTA band ===== */}
      <section className="home-cta-band" ref={addRevealRef}>
        <h2>Ready to see it on your own documents?</h2>
        <p>Start with one asset and its latest service report.</p>
        <button className="btn-primary btn-lg" onClick={onGetStarted}>Get Started — It's Free</button>
      </section>

      {/* ===== Footer ===== */}
      <footer id="contact" className="home-footer">
        <div className="home-footer-brand">
          <div className="home-logo">
            <svg width="24" height="24" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
              <defs>
                <linearGradient id="homeFooterGradient" x1="2" y1="2" x2="30" y2="30" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#FF6A1A" />
                  <stop offset="100%" stopColor="#34C3D9" />
                </linearGradient>
              </defs>
              <line x1="16" y1="16" x2="6" y2="7" stroke="url(#homeFooterGradient)" strokeWidth="1.6" strokeLinecap="round" />
              <line x1="16" y1="16" x2="26" y2="7" stroke="url(#homeFooterGradient)" strokeWidth="1.6" strokeLinecap="round" />
              <line x1="16" y1="16" x2="6" y2="25" stroke="url(#homeFooterGradient)" strokeWidth="1.6" strokeLinecap="round" />
              <line x1="16" y1="16" x2="26" y2="25" stroke="url(#homeFooterGradient)" strokeWidth="1.6" strokeLinecap="round" />
              <circle cx="16" cy="16" r="5.5" fill="url(#homeFooterGradient)" />
              <circle cx="6" cy="7" r="2.6" fill="#FF6A1A" />
              <circle cx="26" cy="7" r="2.6" fill="#34C3D9" />
              <circle cx="6" cy="25" r="2.6" fill="#34C3D9" />
              <circle cx="26" cy="25" r="2.6" fill="#FF6A1A" />
            </svg>
            <span>Industrial Nexus</span>
          </div>
          <p>Unified intelligence for the industrial world.</p>
        </div>

        <div className="home-footer-col">
          <h4>Product</h4>
          <a href="#features" onClick={(e) => handleNavClick(e, "features")}>Features</a>
          <a href="#pricing" onClick={(e) => handleNavClick(e, "pricing")}>Pricing</a>
          <a href="#faq" onClick={(e) => handleNavClick(e, "faq")}>FAQ</a>
        </div>

        <div className="home-footer-col">
          <h4>Account</h4>
          <a href="#security" onClick={(e) => handleNavClick(e, "security")}>Security</a>
        </div>

        <p className="home-footer-copy">© 2026 Industrial Nexus. Built for Industry 4.0.</p>
      </footer>

      {/* ---- Back to top ---- */}
      <button
        className={`home-scroll-top ${showScrollTop ? "visible" : ""}`}
        onClick={handleScrollTop}
        aria-label="Back to top"
      >
        ↑
      </button>
    </div>
  );
}
