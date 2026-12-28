"use client";

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity,
  ArrowUpRight,
  Bike,
  Check,
  ChevronDown,
  CircleHelp,
  Command,
  MapPinned,
  Menu,
  Package,
  Plug,
  Radio,
  X,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useApi } from '@/components/providers/ApiProvider';
import type { ActorRole } from '@/types/domain';

const navigation = [
  { href: '/', label: 'Overview', icon: Activity },
  { href: '/dispatch', label: 'Dispatch', icon: Radio },
  { href: '/orders', label: 'Orders', icon: Package },
  { href: '/riders', label: 'Riders', icon: Bike },
  { href: '/tracking', label: 'Tracking', icon: MapPinned },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { session, sessionConfigured, updateSession, disconnect } = useApi();
  const [menuOpen, setMenuOpen] = useState(false);
  const [connectionOpen, setConnectionOpen] = useState(false);
  const [baseUrl, setBaseUrl] = useState(session.baseUrl);
  const [actorId, setActorId] = useState(session.actorId);
  const [role, setRole] = useState<ActorRole>(session.role);
  const [token, setToken] = useState(session.token);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setBaseUrl(session.baseUrl);
    setActorId(session.actorId);
    setRole(session.role);
    setToken(session.token);
  }, [session]);

  useEffect(() => {
    setMenuOpen(false);
    setConnectionOpen(false);
  }, [pathname]);

  function handleConnect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    updateSession({ baseUrl: baseUrl.trim(), actorId: actorId.trim(), role, token: token.trim() });
    setSaved(true);
    window.setTimeout(() => setSaved(false), 2400);
  }

  const activeLabel = navigation.find((item) => item.href === pathname)?.label ?? 'Workspace';

  return (
    <>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="site-header">
        <Link className="brand-lockup" href="/" aria-label="Tomato Live home">
          <span className="brand-symbol">T</span>
          <span className="brand-word">tomato<span>live</span></span>
        </Link>

        <button
          className="mobile-menu-toggle"
          type="button"
          aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((value) => !value)}
        >
          {menuOpen ? <X size={21} /> : <Menu size={21} />}
        </button>

        <nav className={'primary-nav' + (menuOpen ? ' is-open' : '')} aria-label="Primary navigation">
          {navigation.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className={'nav-link' + (pathname === href ? ' is-active' : '')}
              aria-current={pathname === href ? 'page' : undefined}
            >
              <Icon size={16} strokeWidth={1.8} />
              <span>{label}</span>
            </Link>
          ))}
        </nav>

        <div className="header-actions">
          <span className="environment-tag"><span className="environment-dot" /> DEVELOPMENT</span>
          <button
            className={'connection-trigger' + (sessionConfigured ? ' is-configured' : '')}
            type="button"
            onClick={() => setConnectionOpen((value) => !value)}
            aria-expanded={connectionOpen}
          >
            <Plug size={15} />
            <span>{sessionConfigured ? 'Session ready' : 'Connect API'}</span>
            <ChevronDown size={14} />
          </button>
        </div>
      </header>

      {connectionOpen && (
        <section className="connection-panel" aria-label="API connection settings">
          <div className="connection-panel-head">
            <div>
              <span className="eyebrow">DEVELOPMENT SESSION</span>
              <h2>Connect your API</h2>
              <p>The backend currently accepts existing JWT bearer tokens. There is no public login or token-issuing route.</p>
            </div>
            <button className="icon-button" type="button" onClick={() => setConnectionOpen(false)} aria-label="Close connection settings">
              <X size={18} />
            </button>
          </div>
          <form className="connection-form" onSubmit={handleConnect}>
            <label>
              API base URL
              <input value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="http://localhost:4000" required type="url" />
            </label>
            <div className="form-row">
              <label>
                Actor ID
                <input value={actorId} onChange={(event) => setActorId(event.target.value)} placeholder="Actor UUID" required />
              </label>
              <label>
                Role
                <select value={role} onChange={(event) => setRole(event.target.value as ActorRole)}>
                  <option value="admin">Admin</option>
                  <option value="customer">Customer</option>
                  <option value="restaurant">Restaurant</option>
                  <option value="rider">Rider</option>
                </select>
              </label>
            </div>
            <label>
              Bearer token
              <input value={token} onChange={(event) => setToken(event.target.value)} placeholder="Paste an existing token" type="password" autoComplete="off" required />
            </label>
            <p className="connection-security-note">Token remains in memory only. Role and actor must match the claims and active actor record checked by the backend.</p>
            <div className="connection-actions">
              {sessionConfigured && <button className="button button-quiet" type="button" onClick={() => { disconnect(); setToken(''); setActorId(''); }}>Disconnect</button>}
              <button className="button button-primary" type="submit">
                {saved ? <Check size={16} /> : <Plug size={16} />}
                {saved ? 'Saved in this session' : 'Save connection'}
              </button>
            </div>
          </form>
        </section>
      )}

      <div className="page-context">
        <span>WORKSPACE <b>/</b> {activeLabel.toUpperCase()}</span>
        <span className="context-note"><Command size={13} /> OPERATIONS CONSOLE</span>
      </div>

      <main id="main-content" className="main-content">
        {children}
      </main>

      <footer className="site-footer">
        <Link className="footer-brand" href="/">TOMATO<span>LIVE</span></Link>
        <p>Good food. Thoughtful delivery. Clear operations.</p>
        <span className="footer-meta"><CircleHelp size={14} /> Built for the people keeping the city moving <ArrowUpRight size={13} /></span>
      </footer>
    </>
  );
}
