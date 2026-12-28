import Link from 'next/link';
import { ArrowRight, CheckCircle2, Clock3, Database, MapPinned, Radio, ShieldCheck, Zap } from 'lucide-react';

const stages = [
  { number: '01', title: 'Order becomes ready', text: 'The restaurant marks an eligible, paid order as READY.', icon: CheckCircle2 },
  { number: '02', title: 'Worker evaluates riders', text: 'The asynchronous dispatch worker ranks eligible riders using location freshness, distance and capacity.', icon: MapPinned },
  { number: '03', title: 'Offer is reserved', text: 'A pending offer reserves capacity and is delivered to the selected rider.', icon: Radio },
  { number: '04', title: 'Accept or progress', text: 'The rider accepts, or the offer expires and the worker progresses to another candidate.', icon: Zap },
];

export function DispatchPage() {
  return (
    <div className="subpage">
      <section className="subpage-hero">
        <span className="eyebrow"><span className="eyebrow-mark" /> OPERATIONS / DISPATCH</span>
        <h1>From ready<br /><em>to on the way.</em></h1>
        <p>Dispatch runs asynchronously, so order requests stay responsive while rider selection and offer progression happen in the worker.</p>
        <div className="hero-facts"><span><Clock3 size={15} /> 30-second offer window</span><span><ShieldCheck size={15} /> Capacity protected</span></div>
      </section>

      <section className="section-block dispatch-flow-section">
        <div className="section-intro"><div><span className="eyebrow">THE HAND-OFF</span><h2>A considered<br /><em>four-step flow.</em></h2></div><p>Each step has a clear job. The database remains the source of truth, while the queue helps work move reliably.</p></div>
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
          <div><span>5s</span><p><strong>Location cadence</strong><small>Rider clients are expected to send location updates periodically.</small></p></div>
          <div><span>60s</span><p><strong>Presence threshold</strong><small>Riders without a recent location update are treated as stale.</small></p></div>
        </div>
      </section>

      <section className="dispatch-status-row">
        <div><Database size={20} /><div><strong>Queue inspection is not exposed yet</strong><p>The API does not currently provide a dispatch queue listing or worker telemetry endpoint. This page explains the verified workflow rather than inventing live queue rows.</p></div></div>
        <Link className="button button-primary" href="/orders">Look up an order <ArrowRight size={16} /></Link>
      </section>
    </div>
  );
}
