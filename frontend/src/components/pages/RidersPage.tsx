"use client";

import Image from 'next/image';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Bike, CheckCircle2, LocateFixed, LoaderCircle, Radio, RefreshCw, ShieldAlert, Square } from 'lucide-react';
import { useApi } from '@/components/providers/ApiProvider';
import { ApiError } from '@/lib/api';
import { assets } from '@/lib/assets';
import type { AcceptOfferResponse, RiderLocationResponse, RiderOffer } from '@/types/domain';

export function RidersPage() {
  const { request, session, sessionConfigured } = useApi();
  const [offers, setOffers] = useState<RiderOffer[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadingOffers, setLoadingOffers] = useState(false);
  const [locationBusy, setLocationBusy] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [assignment, setAssignment] = useState<AcceptOfferResponse | null>(null);
  const [acceptingOfferId, setAcceptingOfferId] = useState<string | null>(null);
  const [lastLocation, setLastLocation] = useState<RiderLocationResponse | null>(null);
  const sendingLocation = useRef(false);

  const isRiderSession = sessionConfigured && session.role === 'rider';

  const loadOffers = useCallback(async () => {
    if (!isRiderSession || !session.actorId.trim()) {
      setError('Connect an authenticated rider session before loading offers.');
      return;
    }
    setLoadingOffers(true);
    setError('');
    try {
      const result = await request<{ offers: RiderOffer[] }>('/api/riders/' + encodeURIComponent(session.actorId) + '/offers');
      setOffers(result.offers);
      setLoaded(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load rider offers.');
    } finally {
      setLoadingOffers(false);
    }
  }, [isRiderSession, request, session.actorId]);

  const sendLocation = useCallback(async (): Promise<boolean> => {
    if (!isRiderSession || !session.actorId.trim()) {
      setError('Connect an authenticated rider session before sharing location.');
      return false;
    }
    if (!navigator.geolocation) {
      setError('Geolocation is not available in this browser.');
      return false;
    }
    if (sendingLocation.current) return false;

    sendingLocation.current = true;
    setLocationBusy(true);
    setError('');
    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 });
      });
      const result = await request<RiderLocationResponse>('/api/riders/' + encodeURIComponent(session.actorId) + '/location', {
        method: 'POST',
        body: JSON.stringify({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          heading: position.coords.heading ?? undefined,
          speed_mps: position.coords.speed ?? undefined,
          recorded_at: new Date(position.timestamp).toISOString(),
        }),
      });
      setLastLocation(result);
      setNotice('Location accepted. Server last-seen: ' + new Date(result.last_seen_at).toLocaleTimeString() + '.');
      return true;
    } catch (caught) {
      const geoError = caught as GeolocationPositionError;
      if (
        (typeof geoError.code === 'number' && geoError.code === geoError.PERMISSION_DENIED) ||
        (caught instanceof ApiError && [401, 403, 409].includes(caught.status))
      ) {
        setSharing(false);
      }
      setError(caught instanceof Error ? caught.message : 'Location update failed.');
      return false;
    } finally {
      sendingLocation.current = false;
      setLocationBusy(false);
    }
  }, [isRiderSession, request, session.actorId]);

  useEffect(() => {
    if (!isRiderSession) setSharing(false);
  }, [isRiderSession]);

  useEffect(() => {
    if (!sharing) return;
    const interval = window.setInterval(() => { void sendLocation(); }, 5000);
    return () => window.clearInterval(interval);
  }, [sendLocation, sharing]);

  async function acceptOffer(offer: RiderOffer) {
    if (!isRiderSession) return;
    setError('');
    setNotice('');
    setAssignment(null);
    setAcceptingOfferId(offer.offer_id);
    try {
      const result = await request<AcceptOfferResponse>('/api/riders/' + encodeURIComponent(session.actorId) + '/offers/' + encodeURIComponent(offer.offer_id) + '/accept', { method: 'POST' });
      setAssignment(result);
      setNotice('Offer accepted and an assignment was created.');
      await loadOffers();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not accept this offer.');
    } finally {
      setAcceptingOfferId(null);
    }
  }

  async function startSharing() {
    const accepted = await sendLocation();
    if (accepted) setSharing(true);
  }

  return (
    <div className="subpage">
      <section className="subpage-hero rider-hero">
        <span className="eyebrow"><span className="eyebrow-mark" /> OPERATIONS / RIDER TOOLS</span>
        <h1>Keep the city<br /><em>moving forward.</em></h1>
        <p>Review pending delivery offers, accept your assignment and share a location ping with clear permission and control.</p>
        <div className="hero-facts"><span><Bike size={15} /> Rider-owned offers</span><span><ShieldAlert size={15} /> Location is opt-in</span></div>
      </section>
      {!sessionConfigured && <div className="inline-notice page-notice"><ShieldAlert size={18} /><span>Connect an existing rider actor ID and bearer token using <strong>Connect API</strong> above.</span></div>}
      {sessionConfigured && session.role !== 'rider' && <div className="inline-notice page-notice"><ShieldAlert size={18} /><span>The connected role is <strong>{session.role}</strong>. Offer acceptance and a rider's own location updates require a rider token.</span></div>}
      <section className="rider-tools-grid">
        <article className="tool-panel rider-offers-panel">
          <div className="tool-panel-heading"><span className="tool-icon"><Bike size={19} /></span><div><span className="eyebrow">INCOMING WORK</span><h2>Pending offers</h2><p>Live response from the authenticated rider offers endpoint.</p></div></div>
          <button className="button button-primary" type="button" onClick={() => void loadOffers()} disabled={loadingOffers || !isRiderSession}>
            {loadingOffers ? <LoaderCircle className="spin" size={16} /> : <RefreshCw size={16} />} Refresh offers
          </button>
          {loaded && offers.length === 0 && <div className="empty-panel"><CheckCircle2 size={24} /><strong>All caught up</strong><p>No pending offers were returned for this rider.</p></div>}
          {offers.length > 0 && <div className="offer-list">{offers.map((offer) => (
            <div className="offer-row" key={offer.offer_id}>
              <div><span className="eyebrow">ORDER REFERENCE</span><strong>{offer.order_id}</strong><small className="mono">OFFER {offer.offer_id}</small></div>
              <button className="button button-primary button-small" type="button" onClick={() => void acceptOffer(offer)} disabled={!isRiderSession || acceptingOfferId !== null}>
                {acceptingOfferId === offer.offer_id ? <LoaderCircle size={14} className="spin" /> : 'Accept'} <ArrowRight size={14} />
              </button>
            </div>
          ))}</div>}
          {assignment && <div className="assignment-confirmation"><CheckCircle2 size={17} /><span>Assignment {assignment.assignment_id} created for order {assignment.order_id}.</span></div>}
        </article>
        <article className="tool-panel location-panel location-panel-rich">
          <div className="tool-panel-heading"><span className="tool-icon tool-icon-amber"><LocateFixed size={19} /></span><div><span className="eyebrow">LOCATION PRESENCE</span><h2>Share your position</h2><p>One-time pings or an opt-in five-second update cadence while this page remains open.</p></div></div>
          <div className="location-art-card">
            <Image src={assets.food.skewers} alt="Food photography used as a decorative brand image" fill sizes="(max-width: 700px) 100vw, 28vw" />
            <div className="location-art-overlay"><span className={'sharing-indicator' + (sharing ? ' is-active' : '')} /><strong>{sharing ? 'LOCATION SHARING ON' : 'LOCATION SHARING OFF'}</strong><small>{sharing ? 'Browser permission granted · 5 second cadence' : 'Nothing is sent until you start sharing'}</small></div>
          </div>
          <div className="location-actions">
            <button className="button button-dark" type="button" onClick={() => void sendLocation()} disabled={locationBusy || !isRiderSession}>{locationBusy ? <LoaderCircle className="spin" size={16} /> : <LocateFixed size={16} />} Send one ping</button>
            {sharing ? <button className="button button-danger" type="button" onClick={() => setSharing(false)}><Square size={14} /> Stop sharing</button> : <button className="button button-outline" type="button" onClick={() => void startSharing()} disabled={locationBusy || !isRiderSession}><Radio size={16} /> Start 5s sharing</button>}
          </div>
          <small className="privacy-note">Sharing stops when you press Stop, disconnect the session, navigate away or close the tab. Location is not sent in the background after the page is closed.</small>
          {lastLocation && <p className="location-confirmation">Last accepted at {new Date(lastLocation.last_seen_at).toLocaleTimeString()} · sample {new Date(lastLocation.location_recorded_at).toLocaleTimeString()}</p>}
        </article>
      </section>
      {error && <p className="form-feedback is-error" role="alert">{error}</p>}
      {notice && <p className="form-feedback is-success" role="status">{notice}</p>}
    </div>
  );
}
