import { MapPinned, Radio, Route, ShieldCheck } from 'lucide-react';
import { OrderLookup } from '@/components/orders/OrderLookup';

export function TrackingPage() {
  return (
    <div className="subpage">
      <section className="subpage-hero tracking-hero">
        <span className="eyebrow"><span className="eyebrow-mark" /> OPERATIONS / ORDER TRACKING</span>
        <h1>Every journey<br /><em>has a story.</em></h1>
        <p>Inspect an order's current status and understand which tracking signals are available from the connected API.</p>
        <div className="hero-facts"><span><MapPinned size={15} /> Order-aware</span><span><ShieldCheck size={15} /> Access controlled</span></div>
      </section>

      <div className="tracking-layout">
        <OrderLookup title="Track by order ID" description="Retrieve the authorized order record before reviewing tracking availability." />
        <aside className="tracking-availability">
          <span className="tool-icon"><Radio size={19} /></span>
          <span className="eyebrow">REALTIME CHANNEL</span>
          <h2>Live stream<br /><em>not connected.</em></h2>
          <p>The SSE tracking endpoint is documented in the project contract but is not yet registered in the running backend. No live GPS or ETA is shown here.</p>
          <div className="availability-list">
            <span><i className="availability-dot is-available" /> Order lookup API <b>Available</b></span>
            <span><i className="availability-dot is-pending" /> Rider GPS stream <b>Planned</b></span>
            <span><i className="availability-dot is-pending" /> Verified ETA <b>Planned</b></span>
          </div>
          <div className="tracking-route-graphic"><Route size={28} /><span>TRACKING / PHASE 08</span></div>
        </aside>
      </div>
    </div>
  );
}
