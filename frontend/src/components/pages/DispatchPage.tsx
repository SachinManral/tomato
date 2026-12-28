"use client";

import Image from 'next/image';
import Link from 'next/link';
import {
  ArrowRight,
  CheckCircle2,
  Clock3,
  Database,
  MapPinned,
  Radio,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { CityScene } from '@/components/3d/CityScene';
import { OrderLookup } from '@/components/orders/OrderLookup';
import { assets } from '@/lib/assets';

const stages = [
  { number: '01', title: 'Order becomes ready', text: 'The restaurant marks a paid order READY.', icon: CheckCircle2 },
  { number: '02', title: 'Worker evaluates riders', text: 'Eligible, fresh and available riders are ranked by the dispatch worker.', icon: MapPinned },
  { number: '03', title: 'Offer is reserved', text: 'A pending offer reserves capacity and is delivered to the rider.', icon: Radio },
  { number: '04', title: 'Accept or progress', text: 'The rider accepts, or the offer expires and the worker advances.', icon: Zap },
];

export function DispatchPage() {
  return (
    <div className="subpage">
      <section className="subpage-hero dispatch-hero-rich">
        <div>
          <span className="eyebrow"><span className="eyebrow-mark" /> OPERATIONS / DISPATCH</span>
          <h1>From ready<br /><em>to on the way.</em></h1>
          <p>Dispatch runs asynchronously, so order requests stay responsive while rider selection, capacity reservation and offer progression happen in the worker.</p>
          <div className="hero-facts"><span><Clock3 size={15} /> 30-second offer window</span><span><ShieldCheck size={15} /> Capacity protected</span></div>
        </div>
        <div className="dispatch-hero-image">
          <Image src={assets.food.plated} alt="A carefully plated meal representing an order ready to leave the kitchen" fill sizes="(max-width: 800px) 100vw, 38vw" />
          <span>FROM THE KITCHEN</span>
        </div>
      </section>

      <section className="section-block dispatch-flow-section">
        <div className="section-intro"><div><span className="eyebrow">THE HAND-OFF</span><h2>A considered<br /><em>four-step flow.</em></h2></div><p>The database remains the source of truth, while the queue helps the asynchronous work move reliably.</p></div>
        <div className="dispatch-flow-grid">
          {stages.map(({ number, title, text, icon: Icon }) => (
            <article className="dispatch-stage" key={number}>
              <span className="stage-number">{number}</span>
              <span className="stage-icon"><Icon size={21} /></span>
              <h3>{title}</h3>
              <p>{text}</p>
              {number !== '04' && <span className="stage-connector"><ArrowRight size={17} /></span>}
            </article>
          ))}
        </div>
      </section>

      <section className="dispatch-rules">
        <div><span className="eyebrow">SYSTEM RULES</span><h2>Small windows.<br /><em>Strong guarantees.</em></h2></div>
        <div className="rule-list">
          <div><span>30s</span><p><strong>Offer window</strong><small>Pending offers expire against server time.</small></p></div>
          <div><span>5s</span><p><strong>Location cadence</strong><small>Rider clients are designed to report location periodically.</small></p></div>
          <div><span>60s</span><p><strong>Presence threshold</strong><small>Riders without a recent location update are treated as stale.</small></p></div>
        </div>
      </section>

      <section className="dispatch-map-layout">
        <CityScene />
        <div className="dispatch-api-note">
          <span className="eyebrow">OPERATOR TOOL</span>
          <h2>Inspect an order<br /><em>before the hand-off.</em></h2>
          <p>Use the order endpoint to retrieve the current state. The backend owns the transition rules and dispatch worker lifecycle.</p>
          <Link className="button button-primary" href="/orders">Open order desk <ArrowRight size={16} /></Link>
        </div>
      </section>

      <section className="dispatch-status-row">
        <div><Database size={20} /><div><strong>Queue inspection is not exposed yet</strong><p>The current API has a live dispatch worker but no public queue listing or telemetry endpoint. This view does not invent queue counts, offers or assignment events.</p></div></div>
        <Link className="button button-outline" href="/riders">Open rider tools <ArrowRight size={16} /></Link>
      </section>

      <section className="dispatch-lookup-section">
        <div><span className="eyebrow">ORDER OPERATIONS</span><h2>Find a specific<br /><em>dispatch candidate.</em></h2></div>
        <OrderLookup title="Inspect order status" description="Retrieve one authorized order and apply only the transitions available to the connected actor." />
      </section>
    </div>
  );
}
