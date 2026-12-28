import Image from 'next/image';
import { MapPinned, Radio, Route, ShieldCheck } from 'lucide-react';
import { CityScene } from '@/components/3d/CityScene';
import { OrderLookup } from '@/components/orders/OrderLookup';
import { assets } from '@/lib/assets';

export function TrackingPage() {
  return (
    <div className="subpage">
      <section className="subpage-hero tracking-hero tracking-hero-rich">
        <div>
          <span className="eyebrow"><span className="eyebrow-mark" /> OPERATIONS / ORDER TRACKING</span>
          <h1>Every journey<br /><em>has a story.</em></h1>
          <p>Inspect an order's current status and understand which tracking signals are available from the connected API.</p>
          <div className="hero-facts"><span><MapPinned size={15} /> Order-aware</span><span><ShieldCheck size={15} /> Access controlled</span></div>
        </div>
        <div className="tracking-hero-image">
          <Image src={assets.food.grilledBowl} alt="Prepared meal from the existing project image library" fill sizes="(max-width: 800px) 100vw, 38vw" />
          <span>THE JOURNEY STARTS HERE</span>
        </div>
      </section>

      <div className="tracking-layout">
        <OrderLookup title="Track by order ID" description="Retrieve the authorized order record and verify its current lifecycle state." />
        <aside className="tracking-availability">
          <span className="tool-icon"><Radio size={19} /></span>
          <span className="eyebrow">REALTIME CHANNEL</span>
          <h2>Live stream<br /><em>not connected.</em></h2>
          <p>The SSE route is described in the API contract but is not registered in the running backend. This page therefore shows actual order lookup only — no invented GPS trail or ETA.</p>
          <div className="availability-list">
            <span><i className="availability-dot is-available" /> Order lookup API <b>Available</b></span>
            <span><i className="availability-dot is-pending" /> Rider GPS stream <b>Not registered</b></span>
            <span><i className="availability-dot is-pending" /> Verified ETA <b>Not available</b></span>
          </div>
          <div className="tracking-route-graphic"><Route size={28} /><span>TRACKING / PHASE 08</span></div>
        </aside>
      </div>

      <section className="tracking-city-section">
        <div><span className="eyebrow">CITY VIEW</span><h2>A route, not a promise.</h2><p>The 3D city is an illustrative visualization only. It is not connected to rider coordinates.</p></div>
        <CityScene />
      </section>
    </div>
  );
}
