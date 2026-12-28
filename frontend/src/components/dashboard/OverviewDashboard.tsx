"use client";

import Image from 'next/image';
import Link from 'next/link';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Bike,
  CheckCircle2,
  Clock3,
  Database,
  MapPinned,
  Package,
  Radio,
  RefreshCw,
  Server,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { assets } from '@/lib/assets';
import { useApi } from '@/components/providers/ApiProvider';
import type { ApiHealth, ApiReadiness } from '@/types/domain';

type ServiceState = 'checking' | 'online' | 'offline' | 'not-ready';

function ServiceItem({ label, detail, state, icon: Icon }: {
  label: string;
  detail: string;
  state: ServiceState;
  icon: typeof Activity;
}) {
  const stateLabel = state === 'checking' ? 'Checking' : state === 'online' ? 'Operational' : state === 'not-ready' ? 'Not ready' : 'Unavailable';
  return (
    <div className="service-item">
      <span className="service-icon"><Icon size={18} /></span>
      <span className="service-copy"><strong>{label}</strong><small>{detail}</small></span>
      <span className={'service-state state-' + state}><i />{stateLabel}</span>
    </div>
  );
}

function CityScene() {
  return (
    <div className="city-scene" role="img" aria-label="Illustrative isometric city with restaurant landmarks and delivery routes. Not live GPS data.">
      <div className="scene-topline"><span><MapPinned size={15} /> CITY NETWORK</span><span className="illustration-label">ILLUSTRATIVE VIEW</span></div>
      <svg className="city-art" viewBox="0 0 760 430" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <defs>
          <linearGradient id="road" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#F1E8D2"/><stop offset="1" stopColor="#DCCFAE"/></linearGradient>
          <linearGradient id="building" x1="0" y1="0" x2="0.8" y2="1"><stop stopColor="#FFF0CE"/><stop offset="1" stopColor="#E9D9B6"/></linearGradient>
          <filter id="shadow" x="-30%" y="-30%" width="160%" height="180%"><feGaussianBlur stdDeviation="9"/></filter>
        </defs>
        <ellipse cx="370" cy="362" rx="300" ry="36" fill="#071E18" opacity=".25" filter="url(#shadow)"/>
        <path d="M40 265L375 70L722 270L386 414L40 265Z" fill="#234A3E" stroke="#426A57" strokeWidth="2"/>
        <path d="M120 265L376 116L638 267L385 378L120 265Z" fill="url(#road)" opacity=".98"/>
        <path d="M40 265L120 265L385 378L386 414L40 265Z" fill="#B6A988" opacity=".65"/>
        <path d="M376 116L385 378" stroke="#C3B695" strokeDasharray="7 8" strokeWidth="2"/>
        <path d="M120 265L638 267" stroke="#C3B695" strokeDasharray="7 8" strokeWidth="2"/>
        <path d="M196 221L459 331M294 166L557 277M474 171L207 321M571 225L304 375" stroke="#F9F1D9" strokeWidth="4" strokeDasharray="14 13" opacity=".9"/>
        <path d="M130 282C208 268 234 194 332 205S478 283 550 232S621 202 666 216" stroke="#F3B259" strokeWidth="5" strokeLinecap="round" strokeDasharray="10 10" className="route-dash"/>
        <path d="M130 282C208 268 234 194 332 205S478 283 550 232S621 202 666 216" stroke="#F3B259" strokeWidth="2" strokeLinecap="round" opacity=".4"/>
        <g className="city-building" transform="translate(155 108)">
          <path d="M0 55L74 12L149 54L74 98L0 55Z" fill="#C5A879"/>
          <path d="M0 55L74 98V186L0 143V55Z" fill="#E8D3AA"/>
          <path d="M74 98L149 54V142L74 186V98Z" fill="#B58D5D"/>
          <path d="M74 12L149 54L74 98L0 55L74 12Z" fill="#FFF0D0"/>
          <path d="M21 68L48 83V110L21 95V68ZM21 111L48 126V153L21 138V111Z" fill="#476B58"/>
          <path d="M92 110L128 89V116L92 137V110ZM92 147L128 126V153L92 174V147Z" fill="#6E8A70"/>
          <path d="M52 43L74 30L97 43L74 56L52 43Z" fill="#F3B259"/>
        </g>
        <g className="city-building" transform="translate(420 56)">
          <path d="M0 50L64 13L127 50L64 88L0 50Z" fill="#C3A77A"/>
          <path d="M0 50L64 88V160L0 123V50Z" fill="#EEDDBA"/>
          <path d="M64 88L127 50V122L64 160V88Z" fill="#AF8B60"/>
          <path d="M64 13L127 50L64 88L0 50L64 13Z" fill="#FFF0D0"/>
          <path d="M17 60L40 73V99L17 86V60ZM17 96L40 109V135L17 122V96Z" fill="#55785F"/>
          <path d="M78 98L109 80V106L78 124V98ZM78 131L109 113V139L78 157V131Z" fill="#6D8C70"/>
        </g>
        <g className="city-building" transform="translate(286 242)">
          <path d="M0 30L53 0L108 30L54 61L0 30Z" fill="#C3A77A"/>
          <path d="M0 30L54 61V123L0 92V30Z" fill="#EEDDBA"/>
          <path d="M54 61L108 30V92L54 123V61Z" fill="#AE8B5D"/>
          <path d="M54 0L108 30L54 61L0 30L54 0Z" fill="#FFF0D0"/>
          <path d="M16 38L36 50V71L16 59V38Z" fill="#55785F"/>
          <path d="M67 70L94 55V77L67 93V70Z" fill="#6D8C70"/>
        </g>
        <g transform="translate(535 132)">
          <path d="M0 23L42 0L84 23L42 47L0 23Z" fill="#F3B259"/>
          <path d="M0 23L42 47V92L0 68V23Z" fill="#F7D28E"/>
          <path d="M42 47L84 23V68L42 92V47Z" fill="#D49B54"/>
          <path d="M13 29L42 13L71 29L42 45L13 29Z" fill="#1E3932"/>
          <path d="M32 29L42 23L52 29L42 35L32 29Z" fill="#F3B259"/>
        </g>
        <g transform="translate(93 225)">
          <circle r="19" fill="#F3B259" opacity=".2"/>
          <circle r="10" fill="#F3B259" stroke="#FFF5DA" strokeWidth="3"/>
          <path d="M-4 -1H4M0 -5V3" stroke="#1E3932" strokeWidth="2" strokeLinecap="round"/>
        </g>
        <g transform="translate(553 229)">
          <circle r="21" fill="#F3B259" opacity=".2"/>
          <circle r="12" fill="#F3B259" stroke="#FFF5DA" strokeWidth="3"/>
          <path d="M-5 1L0 -5L5 1" stroke="#1E3932" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
        </g>
        <g transform="translate(672 216)">
          <circle r="21" fill="#1E3932" stroke="#F3B259" strokeWidth="3"/>
          <path d="M-8 2L-3 -5H5L9 2V7H-8V2Z" fill="#F3B259"/>
          <circle cx="-4" cy="8" r="2.5" fill="#FFF9E7"/><circle cx="6" cy="8" r="2.5" fill="#FFF9E7"/>
        </g>
      </svg>
      <div className="scene-caption"><span><i className="legend-dot restaurant" /> Restaurant node</span><span><i className="legend-dot route" /> Illustrative route</span><span><i className="legend-dot rider" /> Rider marker</span></div>
      <span className="scene-coordinates">TOMATO CITY / CONCEPT 01</span>
    </div>
  );
}

export function OverviewDashboard() {
  const { request } = useApi();
  const [health, setHealth] = useState<ServiceState>('checking');
  const [readiness, setReadiness] = useState<ServiceState>('checking');
  const [database, setDatabase] = useState<ServiceState>('checking');
  const [redis, setRedis] = useState<ServiceState>('checking');
  const [checking, setChecking] = useState(false);
  const [lastChecked, setLastChecked] = useState('');

  const refresh = useCallback(async () => {
    setChecking(true);
    const [healthResult, readyResult] = await Promise.allSettled([
      request<ApiHealth>('/health'),
      request<ApiReadiness>('/ready'),
    ]);

    if (healthResult.status === 'fulfilled' && healthResult.value.status === 'ok') {
      setHealth('online');
    } else {
      setHealth('offline');
    }

    if (readyResult.status === 'fulfilled') {
      setReadiness('online');
      setDatabase(readyResult.value.dependencies?.postgres === 'ok' ? 'online' : 'not-ready');
      setRedis(readyResult.value.dependencies?.redis === 'ok' ? 'online' : 'not-ready');
    } else {
      setReadiness(readyResult.reason?.status === 503 ? 'not-ready' : 'offline');
      setDatabase('not-ready');
      setRedis('not-ready');
    }

    setLastChecked(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    setChecking(false);
  }, [request]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const currentDate = new Date().toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  return (
    <div className="overview-page">
      <section className="editorial-hero">
        <div className="hero-copy">
          <span className="eyebrow"><span className="eyebrow-mark" /> THE TOMATO LIVE OPERATIONS DESK</span>
          <p className="hero-date">{currentDate}</p>
          <h1>Your city,<br /><em>in motion.</em></h1>
          <p className="hero-description">
            The thoughtful way to keep every order, restaurant and rider moving together.
          </p>
          <div className="hero-actions">
            <Link className="button button-primary" href="/dispatch">Explore dispatch <ArrowRight size={17} /></Link>
            <Link className="text-link" href="/orders">Look up an order <ArrowUpRight size={16} /></Link>
          </div>
          <div className="hero-footnote"><ShieldCheck size={15} /> Built around reliable dispatch and clear operational state.</div>
        </div>

        <div className="hero-visual" aria-label="Tomato Live food photography">
          <div className="hero-image hero-image-main">
            <Image src={assets.food.hero} alt="Freshly prepared restaurant dish on a table" fill priority sizes="(max-width: 800px) 100vw, 52vw" />
            <span className="image-caption">MADE WITH CARE <b>01 / 03</b></span>
          </div>
          <div className="hero-image hero-image-small">
            <Image src={assets.food.platter} alt="A colorful plated meal" fill sizes="(max-width: 800px) 45vw, 20vw" />
          </div>
          <div className="hero-stamp"><span>GOOD<br />FOOD</span><i>✳</i><span>ALWAYS<br />MOVING</span></div>
          <div className="hero-visual-note">A BETTER VIEW OF EVERY DELIVERY</div>
        </div>
      </section>

      <div className="ticker" aria-label="Platform capabilities">
        <div className="ticker-track">
          {Array.from({ length: 2 }).map((_, index) => (
            <span className="ticker-group" key={index}>
              <b>ORDERS</b><i>✳</i><b>DISPATCH</b><i>✳</i><b>RIDER PRESENCE</b><i>✳</i><b>ROUTES</b><i>✳</i><b>DELIVERY OPERATIONS</b><i>✳</i>
            </span>
          ))}
        </div>
      </div>

      <section className="section-block health-section">
        <div className="section-intro">
          <div><span className="eyebrow">A CLEAR VIEW OF THE SYSTEM</span><h2>Everything starts<br /><em>with a healthy system.</em></h2></div>
          <button className="button button-outline button-small" type="button" onClick={() => void refresh()} disabled={checking}>
            <RefreshCw size={15} className={checking ? 'spin' : ''} /> {checking ? 'Checking' : 'Check services'}
          </button>
        </div>
        <div className="service-board">
          <ServiceItem label="API service" detail="Process liveness · GET /health" state={health} icon={Server} />
          <ServiceItem label="PostgreSQL" detail="Database readiness · GET /ready" state={database} icon={Database} />
          <ServiceItem label="Redis" detail="Queue infrastructure readiness" state={redis} icon={Activity} />
        </div>
        <div className="service-board-foot">
          <span><i className="status-pulse" /> Live check from configured API</span>
          <span>{lastChecked ? 'Last checked at ' + lastChecked : 'Waiting for first check'}</span>
        </div>
      </section>

      <section className="section-block city-section">
        <div className="section-intro city-intro">
          <div><span className="eyebrow">THE BIG PICTURE</span><h2>A city that<br /><em>moves as one.</em></h2></div>
          <p>See how the pieces fit together: restaurant readiness, rider assignment and the journey from kitchen to doorstep.</p>
        </div>
        <div className="city-layout">
          <CityScene />
          <aside className="dispatch-note">
            <span className="note-index">01 — THE DISPATCH FLOW</span>
            <h3>Good timing<br />makes great delivery.</h3>
            <p>When an order is ready, the dispatch worker evaluates eligible riders and manages offers without slowing down the order request.</p>
            <ol className="flow-list">
              <li><span>01</span><div><strong>Ready order</strong><small>The restaurant marks the order ready.</small></div></li>
              <li><span>02</span><div><strong>Find a rider</strong><small>Eligible nearby riders are evaluated.</small></div></li>
              <li><span>03</span><div><strong>Offer & assign</strong><small>An offer is accepted or expires before retry.</small></div></li>
            </ol>
            <Link className="text-link" href="/dispatch">Explore dispatch <ArrowUpRight size={16} /></Link>
          </aside>
        </div>
      </section>

      <section className="section-block editorial-feature">
        <div className="feature-image">
          <Image src={assets.food.bowl} alt="Fresh ingredients arranged in a prepared bowl" fill sizes="(max-width: 800px) 100vw, 45vw" />
          <span className="feature-image-tag">FROM KITCHEN TO DOORSTEP</span>
        </div>
        <div className="feature-copy">
          <span className="eyebrow">BUILT FOR THE PEOPLE BEHIND THE JOURNEY</span>
          <h2>Thoughtful tools.<br /><em>Clear decisions.</em></h2>
          <p>Look up an order, review a rider’s pending offers or check service readiness. Each tool is grounded in the data the API actually provides.</p>
          <div className="feature-links">
            <Link href="/orders"><span className="feature-link-icon"><Package size={17} /></span><span><strong>Order lookup</strong><small>Find an order and inspect its current state.</small></span><ArrowUpRight size={17} /></Link>
            <Link href="/riders"><span className="feature-link-icon"><Bike size={17} /></span><span><strong>Rider tools</strong><small>Review offers and send a location update.</small></span><ArrowUpRight size={17} /></Link>
            <Link href="/tracking"><span className="feature-link-icon"><MapPinned size={17} /></span><span><strong>Tracking</strong><small>Inspect order state and tracking availability.</small></span><ArrowUpRight size={17} /></Link>
          </div>
        </div>
      </section>

      <section className="closing-band">
        <div><span className="eyebrow">BUILT FOR REAL-WORLD OPERATIONS</span><h2>Less guesswork.<br /><em>More good journeys.</em></h2></div>
        <div className="closing-actions"><Link className="button button-light" href="/orders">Find an order <ArrowRight size={16} /></Link><span><Clock3 size={14} /> 30-second rider offer window</span></div>
        <div className="closing-decoration"><Zap size={100} strokeWidth={0.6} /></div>
      </section>
    </div>
  );
}
