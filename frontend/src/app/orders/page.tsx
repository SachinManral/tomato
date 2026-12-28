import { OrderLookup } from '@/components/orders/OrderLookup';
import { ArrowUpRight, BookOpenCheck, ShieldCheck } from 'lucide-react';

export default function OrdersPage() {
  return (
    <div className="subpage">
      <section className="subpage-hero orders-hero">
        <span className="eyebrow"><span className="eyebrow-mark" /> OPERATIONS / ORDER DESK</span>
        <h1>Every order,<br /><em>accounted for.</em></h1>
        <p>Retrieve an authorized order record, review its payment and delivery details, and perform an allowed status transition.</p>
        <div className="hero-facts"><span><BookOpenCheck size={15} /> Exact order lookup</span><span><ShieldCheck size={15} /> Backend authorization</span></div>
      </section>
      <OrderLookup />
      <div className="order-page-note"><span><ArrowUpRight size={16} /></span><p><strong>No fabricated order table.</strong> The current API exposes lookup by order ID, not a general order listing endpoint. This workspace only shows records returned by the server.</p></div>
    </div>
  );
}
