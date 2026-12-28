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
  Package,
  RefreshCw,
  Server,
  ShieldCheck,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { CityScene } from '@/components/3d/CityScene';
import { useApi } from '@/components/providers/ApiProvider';
import { assets } from '@/lib/assets';
import type { ApiHealth, ApiReadiness } from '@/types/domain';

type ServiceState = 'checking' | 'online' | 'offline' | 'not-ready';

function ServiceItem({
  label,
  detail,
  state,
  icon: Icon,
}: {
  label: string;
  detail: string;
  state: ServiceState;
  icon: typeof Activity;
}) {
  const stateLabel =
    state === 'checking' ? 'Checking' :
    state === 'online' ? 'Operational' :
    state === 'not-ready' ? 'Not ready' : 'Unavailable';

  return (
    <div className="service-item">
      <span className="service-icon"><Icon size={18} /></span>
      <span className="service-copy"><strong>{label}</strong><small>{detail}</small></span>
      <span className={'service-state state-' + state}><i />{stateLabel}</span>
    </div>
  );
}

const foodTiles = [
  {
    src: assets.food.skewers,
    alt: 'Grilled skewers with fresh herbs and dipping sauce',
    label: 'MADE TO SHARE',
    className: 'food-tile-wide',
  },
  {
    src: assets.food.smoothie,
    alt: 'Fresh strawberry smoothie',
    label: 'A LITTLE SOMETHING SWEET',
    className: '',
  },
  {
    src: assets.food.greens,
    alt: 'Fresh greens served with accompaniments',
    label: 'FRESH FROM THE KITCHEN',
    className: '',
  },
];

export function OverviewDashboard() {
  const { request } = useApi();
  const [health, setHealth] = useState<ServiceState>('checking');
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

    setHealth(
      healthResult.status === 'fulfilled' && healthResult.value.status === 'ok'
        ? 'online'
        : 'offline',
    );

    if (readyResult.status === 'fulfilled') {
      setDatabase(readyResult.value.dependencies?.postgres === 'ok' ? 'online' : 'not-ready');
      setRedis(readyResult.value.dependencies?.redis === 'ok' ? 'online' : 'not-ready');
    } else {
      const isDependencyFailure = readyResult.reason?.status === 503;
      setDatabase(isDependencyFailure ? 'not-ready' : 'offline');
      setRedis(isDependencyFailure ? 'not-ready' : 'offline');
    }

    setLastChecked(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    setChecking(false);
  }, [request]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 30000);
    return () => window.clearInterval(timer);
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
            Every kitchen, every rider, every delivery journey — brought together in one thoughtful operations workspace.
          </p>
          <div className="hero-actions">
            <Link className="button button-primary" href="/dispatch">Explore dispatch <ArrowRight size={17} /></Link>
            <Link className="text-link" href="/orders">Create or find an order <ArrowUpRight size={16} /></Link>
          </div>
          <div className="hero-footnote"><ShieldCheck size={15} /> Real system state. Clear actions. No invented operational data.</div>
        </div>

        <div className="hero-visual hero-visual-rich" aria-label="Tomato Live food photography collage">
          <div className="hero-image hero-image-main">
            <Image src={assets.food.biryani} alt="A freshly prepared rice and chicken dish" fill priority sizes="(max-width: 800px) 100vw, 52vw" />
            <span className="image-caption">MADE WITH CARE <b>01 / TOMATO</b></span>
          </div>
          <div className="hero-image hero-image-small">
            <Image src={assets.food.skewers} alt="Grilled skewers with fresh herbs" fill sizes="(max-width: 800px) 45vw, 20vw" />
          </div>
          <div className="hero-cutout">
            <Image src={assets.illustrations.vegetablePot} alt="" width={250} height={380} priority />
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
            <RefreshCw size={15} className={checking ? 'spin' : ''} /> {checking ? 'Checking' : 'Refresh services'}
          </button>
        </div>
        <div className="service-board">
          <ServiceItem label="API service" detail="Process liveness · GET /health" state={health} icon={Server} />
          <ServiceItem label="PostgreSQL" detail="Database readiness · GET /ready" state={database} icon={Database} />
          <ServiceItem label="Redis" detail="Queue infrastructure readiness" state={redis} icon={Activity} />
        </div>
        <div className="service-board-foot">
          <span><i className="status-pulse" /> Polled from the configured API</span>
          <span>{lastChecked ? 'Last checked ' + lastChecked : 'Waiting for first check'} · refreshes every 30 seconds</span>
        </div>
      </section>

      <section className="section-block city-section">
        <div className="section-intro city-intro">
          <div><span className="eyebrow">THE BIG PICTURE</span><h2>A city that<br /><em>moves as one.</em></h2></div>
          <p>A miniature, animated city gives the dispatch workflow a visual home. It is a concept view, not a live map or actual rider positions.</p>
        </div>
        <div className="city-layout">
          <CityScene />
          <aside className="dispatch-note">
            <span className="note-index">01 — THE DISPATCH FLOW</span>
            <h3>Good timing<br />makes great delivery.</h3>
            <p>When an order becomes ready, the worker evaluates eligible riders and manages offers without slowing down the order request.</p>
            <ol className="flow-list">
              <li><span>01</span><div><strong>Ready order</strong><small>The restaurant marks an eligible order ready.</small></div></li>
              <li><span>02</span><div><strong>Find a rider</strong><small>Fresh location, distance and capacity are evaluated.</small></div></li>
              <li><span>03</span><div><strong>Offer & assign</strong><small>The rider accepts or the offer expires before retry.</small></div></li>
            </ol>
            <Link className="text-link" href="/dispatch">Explore dispatch <ArrowUpRight size={16} /></Link>
          </aside>
        </div>
      </section>

      <section className="section-block food-editorial-section">
        <div className="section-intro">
          <div><span className="eyebrow">THE GOOD PART OF THE JOURNEY</span><h2>Made in kitchens.<br /><em>Moved with care.</em></h2></div>
          <p>Food imagery from the project library adds warmth to the operations experience. These are editorial visuals, not live restaurant listings or menu data.</p>
        </div>
        <div className="food-editorial-grid">
          {foodTiles.map((tile, index) => (
            <article className={'food-editorial-card ' + tile.className} key={tile.label}>
              <div className="food-editorial-image">
                <Image src={tile.src} alt={tile.alt} fill sizes="(max-width: 700px) 100vw, 32vw" />
              </div>
              <span>{String(index + 1).padStart(2, '0')} / {tile.label}</span>
            </article>
          ))}
        </div>
      </section>

      <section className="section-block editorial-feature">
        <div className="feature-image">
          <Image src={assets.food.sandwich} alt="Freshly assembled sandwich with vegetables" fill sizes="(max-width: 800px) 100vw, 45vw" />
          <span className="feature-image-tag">FROM KITCHEN TO DOORSTEP</span>
        </div>
        <div className="feature-copy">
          <span className="eyebrow">BUILT FOR THE PEOPLE BEHIND THE JOURNEY</span>
          <h2>Thoughtful tools.<br /><em>Clear decisions.</em></h2>
          <p>Use the backend capabilities that already exist: create orders, inspect their status, review rider offers, accept assignments and send location pings.</p>
          <div className="feature-links">
            <Link href="/orders"><span className="feature-link-icon"><Package size={17} /></span><span><strong>Order desk</strong><small>Create an order or inspect an authorized order record.</small></span><ArrowUpRight size={17} /></Link>
            <Link href="/riders"><span className="feature-link-icon"><Bike size={17} /></span><span><strong>Rider tools</strong><small>Accept pending offers and share location with permission.</small></span><ArrowUpRight size={17} /></Link>
            <Link href="/tracking"><span className="feature-link-icon"><Clock3 size={17} /></span><span><strong>Tracking</strong><small>Inspect order state and tracking availability.</small></span><ArrowUpRight size={17} /></Link>
          </div>
        </div>
      </section>

      <section className="closing-band">
        <div><span className="eyebrow">BUILT FOR REAL-WORLD OPERATIONS</span><h2>Less guesswork.<br /><em>More good journeys.</em></h2></div>
        <div className="closing-actions"><Link className="button button-light" href="/orders">Create an order <ArrowRight size={16} /></Link><span><CheckCircle2 size={14} /> Idempotent order creation</span></div>
        <div className="closing-decoration"><Package size={100} strokeWidth={0.6} /></div>
      </section>
    </div>
  );
}
