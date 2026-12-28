"use client";

import Image from 'next/image';
import { useState, type FormEvent } from 'react';
import { ArrowRight, ClipboardList, LoaderCircle, MapPin, ShieldAlert } from 'lucide-react';
import { assets } from '@/lib/assets';
import { ApiError } from '@/lib/api';
import { useApi } from '@/components/providers/ApiProvider';
import type { ActorRole, OrderStatus, OrderSummary } from '@/types/domain';

const transitions: Record<ActorRole, Partial<Record<OrderStatus, OrderStatus[]>>> = {
  admin: {
    PLACED: ['CANCELLED'],
    ACCEPTED: ['CANCELLED'],
    READY: ['PICKED_UP', 'CANCELLED'],
    PICKED_UP: ['DELIVERED'],
  },
  customer: {},
  restaurant: {
    PLACED: ['ACCEPTED', 'CANCELLED'],
    ACCEPTED: ['READY'],
  },
  rider: {
    READY: ['PICKED_UP'],
    PICKED_UP: ['DELIVERED'],
  },
};

function readable(value: string) {
  return value.toLowerCase().replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function OrderLookup({ title = 'Find an order', description = 'Enter an order UUID to retrieve its authorized details.' }: {
  title?: string;
  description?: string;
}) {
  const { request, session, sessionConfigured } = useApi();
  const [orderId, setOrderId] = useState('');
  const [order, setOrder] = useState<OrderSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [requestId, setRequestId] = useState('');

  async function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError('');
    setMessage('');
    setRequestId('');
    setOrder(null);
    try {
      const result = await request<OrderSummary>('/api/orders/' + encodeURIComponent(orderId.trim()));
      setOrder(result);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not retrieve this order.');
      setRequestId(caught instanceof ApiError ? caught.requestId ?? '' : '');
    } finally {
      setLoading(false);
    }
  }

  async function changeStatus(nextStatus: OrderStatus) {
    if (!order) return;
    setLoading(true);
    setError('');
    setMessage('');
    try {
      const updated = await request<OrderSummary>('/api/orders/' + encodeURIComponent(order.id) + '/status', {
        method: 'POST',
        body: JSON.stringify({ newStatus: nextStatus }),
      });
      setOrder(updated);
      setMessage('Order status updated to ' + readable(nextStatus) + '.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The status could not be updated.');
      setRequestId(caught instanceof ApiError ? caught.requestId ?? '' : '');
    } finally {
      setLoading(false);
    }
  }

  const availableTransitions = order ? (transitions[session.role][order.status] ?? []).filter((status) => {
    if (status === 'ACCEPTED') return order.payment_status === 'SUCCEEDED';
    if (status === 'CANCELLED' && order.status === 'PLACED') return order.payment_status === 'PENDING';
    return true;
  }) : [];

  return (
    <section className="tool-panel order-lookup-panel">
      <div className="tool-panel-heading">
        <span className="tool-icon"><ClipboardList size={19} /></span>
        <div><span className="eyebrow">ORDER EXPLORER</span><h2>{title}</h2><p>{description}</p></div>
      </div>
      <form className="lookup-form" onSubmit={handleSearch}>
        <label htmlFor="order-id">Order ID</label>
        <div className="search-control">
          <Image src={assets.icons.search} alt="" width={18} height={18} />
          <input id="order-id" value={orderId} onChange={(event) => setOrderId(event.target.value)} placeholder="Paste an order UUID" required />
          <button className="button button-primary" type="submit" disabled={loading || !sessionConfigured || !orderId.trim()}>
            {loading ? <LoaderCircle className="spin" size={16} /> : <span>Search order <ArrowRight size={16} /></span>}
          </button>
        </div>
      </form>

      {!sessionConfigured && (
        <div className="inline-notice"><ShieldAlert size={17} /><span>Connect an existing actor ID and bearer token using <strong>Connect API</strong> above to access protected order details.</span></div>
      )}
      {error && <p className="form-feedback is-error" role="alert">{error}{requestId ? <small className="request-reference">Request ID: {requestId}</small> : null}</p>}
      {message && <p className="form-feedback is-success" role="status">{message}</p>}

      {order && (
        <div className="order-result">
          <div className="order-result-head">
            <div><span className="eyebrow">ORDER RECORD</span><strong className="order-reference">{order.id}</strong></div>
            <span className={'status-pill status-' + order.status.toLowerCase()}>{readable(order.status)}</span>
          </div>
          <div className="order-facts">
            <div><small>Order total</small><strong>{order.currency ?? 'INR'} {Number(order.total).toFixed(2)}</strong></div>
            <div><small>Payment</small><strong>{order.payment_status ? readable(order.payment_status) : 'Not returned'}</strong></div>
            <div><small>Created</small><strong>{order.created_at ? new Date(order.created_at).toLocaleString() : 'Not returned'}</strong></div>
          </div>
          {order.delivery_address && (
            <div className="delivery-address"><MapPin size={17} /><span>{Object.entries(order.delivery_address).filter(([key, value]) => !['lat', 'lng'].includes(key) && typeof value === 'string').map(([, value]) => value).join(', ') || 'Address fields returned by the API'}</span></div>
          )}
          <div className="order-result-foot">
            <span>STATUS ACTIONS · {session.role.toUpperCase()}</span>
            {availableTransitions.length > 0 ? (
              <div className="action-row">
                {availableTransitions.map((status) => (
                  <button className={status === 'CANCELLED' ? 'button button-danger' : 'button button-primary'} key={status} type="button" onClick={() => void changeStatus(status)} disabled={loading}>
                    {readable(status)} <ArrowRight size={14} />
                  </button>
                ))}
              </div>
            ) : <small>No transition is available for this role and current order state. The backend remains the final authorization authority.</small>}
          </div>
        </div>
      )}
    </section>
  );
}
