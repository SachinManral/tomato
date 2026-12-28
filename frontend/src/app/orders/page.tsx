import Image from 'next/image';
import { ArrowUpRight, BookOpenCheck, ShieldCheck } from 'lucide-react';
import { CreateOrderForm } from '@/components/orders/CreateOrderForm';
import { OrderLookup } from '@/components/orders/OrderLookup';
import { assets } from '@/lib/assets';

export default function OrdersPage() {
  return (
    <div className="subpage">
      <section className="subpage-hero orders-hero">
        <span className="eyebrow"><span className="eyebrow-mark" /> OPERATIONS / ORDER DESK</span>
        <h1>Every order,<br /><em>accounted for.</em></h1>
        <p>Create customer orders with idempotency protection, retrieve authorized records, and perform backend-approved status transitions.</p>
        <div className="hero-facts"><span><BookOpenCheck size={15} /> Order creation & lookup</span><span><ShieldCheck size={15} /> Server-side authorization</span></div>
      </section>

      <div className="orders-workspace-grid">
        <CreateOrderForm />
        <OrderLookup />
      </div>

      <section className="order-editorial-strip">
        <div className="order-editorial-image">
          <Image src={assets.food.plated} alt="Carefully plated meal from the existing Tomato Live food image library" fill sizes="(max-width: 700px) 100vw, 38vw" />
        </div>
        <div>
          <span className="eyebrow">TRUST THE SOURCE OF TRUTH</span>
          <h2>Prices come from<br /><em>the kitchen, not the browser.</em></h2>
          <p>The backend validates restaurant ownership of menu items, calculates trusted prices, stores an immutable order snapshot and protects repeated submissions with an idempotency key.</p>
          <p className="small-muted">Restaurant and menu directory endpoints are not available yet. Enter IDs that already exist in the database.</p>
        </div>
      </section>
      <div className="order-page-note"><span><ArrowUpRight size={16} /></span><p><strong>Current API boundary.</strong> There is no general order-list or menu-catalog endpoint. The interface creates and retrieves specific orders without inventing catalogue records.</p></div>
    </div>
  );
}
