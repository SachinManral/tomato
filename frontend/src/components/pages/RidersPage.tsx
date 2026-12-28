"use client";

import { useState } from 'react';
import { ArrowRight, Bike, CheckCircle2, LocateFixed, LoaderCircle, RefreshCw, ShieldAlert } from 'lucide-react';
import { useApi } from '@/components/providers/ApiProvider';
import type { RiderOffer } from '@/types/domain';

export function RidersPage() {
  const { request, session, sessionConfigured } = useApi();
  const [offers, setOffers] = useState<RiderOffer[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function loadOffers() {
    if (!session.actorId.trim()) {
      setError('Add the rider actor ID in Connect API first.');
      return;
    }
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const result = await request<{ offers: RiderOffer[] }>('/api/riders/' + encodeURIComponent(session.actorId) + '/offers');
      setOffers(result.offers);
      setLoaded(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load rider offers.');
    } finally {
      setLoading(false);
    }
  }

  async function acceptOffer(offer: RiderOffer) {
    setLoading(true);
    setError('');
    setNotice('');
    try {
      await request('/api/riders/' + encodeURIComponent(session.actorId) + '/offers/' + encodeURIComponent(offer.offer_id) + '/accept', { method: 'POST' });
      setNotice('Offer accepted. Assignment confirmation was returned by the API.');
      await loadOffers();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not accept this offer.');
      setLoading(false);
    }
  }

  function sendLocation() {
    if (!navigator.geolocation) {
      setError('Geolocation is not available in this browser.');
      return;
    }
    setLoading(true);
    setError('');
    setNotice('');
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        try {
          const result = await request<{ accepted: boolean; last_seen_at: string }>(
            '/api/riders/' + encodeURIComponent(session.actorId) + '/location',
            {
              method: 'POST',
              body: JSON.stringify({
                lat: position.coords.latitude,
                lng: position.coords.longitude,
                heading: position.coords.heading ?? undefined,
                speed_mps: position.coords.speed ?? undefined,
                recorded_at: new Date(position.timestamp).toISOString(),
              }),
            },
          );
          setNotice(result.accepted ? 'Location update accepted at ' + new Date(result.last_seen_at).toLocaleTimeString() + '.' : 'The location update was not accepted.');
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : 'Location update failed.');
        } finally {
          setLoading(false);
        }
      },
      (geoError) => {
        setError(geoError.message || 'Location permission was not granted.');
        setLoading(false);
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 },
    );
  }

  return (
    <div className="subpage">
      <section className="subpage-hero rider-hero">
        <span className="eyebrow"><span className="eyebrow-mark" /> OPERATIONS / RIDER TOOLS</span>
        <h1>Keep the city<br /><em>moving forward.</em></h1>
        <p>Review pending delivery offers and send an intentional location update from an authenticated rider session.</p>
        <div className="hero-facts"><span><Bike size={15} /> Rider-owned offers</span><span><ShieldAlert size={15} /> Permission required</span></div>
      </section>

      {!sessionConfigured && <div className="inline-notice page-notice"><ShieldAlert size={18} /><span>Connect an existing rider actor ID and bearer token using <strong>Connect API</strong> above. Credentials are kept in memory only.</span></div>}
      {sessionConfigured && session.role !== 'rider' && <div className="inline-notice page-notice"><ShieldAlert size={18} /><span>The connected role is <strong>{session.role}</strong>. Rider offer acceptance requires a rider actor.</span></div>}

      <section className="rider-tools-grid">
        <article className="tool-panel rider-offers-panel">
          <div className="tool-panel-heading">
            <span className="tool-icon"><Bike size={19} /></span>
            <div><span className="eyebrow">INCOMING WORK</span><h2>Pending offers</h2><p>Offers returned by the authenticated rider endpoint.</p></div>
          </div>
          <button className="button button-primary" type="button" onClick={() => void loadOffers()} disabled={loading || !sessionConfigured || session.role !== 'rider'}>
            {loading ? <LoaderCircle className="spin" size={16} /> : <RefreshCw size={16} />} Refresh offers
          </button>
          {loaded && offers.length === 0 && <div className="empty-panel"><CheckCircle2 size={24} /><strong>All caught up</strong><p>No pending offers were returned for this rider.</p></div>}
          {offers.length > 0 && <div className="offer-list">{offers.map((offer) => (
            <div className="offer-row" key={offer.offer_id}>
              <div><span className="eyebrow">ORDER REFERENCE</span><strong>{offer.order_id}</strong><small className="mono">OFFER {offer.offer_id}</small></div>
              <button className="button button-primary button-small" type="button" onClick={() => void acceptOffer(offer)} disabled={loading}>Accept <ArrowRight size={14} /></button>
            </div>
          ))}</div>}
        </article>

        <article className="tool-panel location-panel">
          <div className="tool-panel-heading">
            <span className="tool-icon tool-icon-amber"><LocateFixed size={19} /></span>
            <div><span className="eyebrow">LOCATION PRESENCE</span><h2>Send a location ping</h2><p>Your browser asks for permission before sending coordinates to the API.</p></div>
          </div>
          <div className="location-illustration"><div className="location-rings"><span /><i /><b /></div><span>GPS UPDATE</span></div>
          <button className="button button-dark" type="button" onClick={sendLocation} disabled={loading || !sessionConfigured || session.role !== 'rider'}>
            {loading ? <LoaderCircle className="spin" size={16} /> : <LocateFixed size={16} />} Share current location
          </button>
          <small className="privacy-note">One update per click. Location is not shared continuously.</small>
        </article>
      </section>

      {error && <p className="form-feedback is-error" role="alert">{error}</p>}
      {notice && <p className="form-feedback is-success" role="status">{notice}</p>}
    </div>
  );
}
