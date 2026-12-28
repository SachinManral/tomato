"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  LoaderCircle,
  MapPin,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Store,
} from 'lucide-react';
import { useApi } from '@/components/providers/ApiProvider';
import type {
  CatalogMenuItem,
  CatalogRestaurant,
  CreateOrderInput,
  CreateOrderItem,
  CreateOrderResponse,
} from '@/types/domain';

function createIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + '-' + Math.random().toString(36).slice(2);
}

export function CreateOrderForm() {
  const { request, session, sessionConfigured } = useApi();
  const [restaurants, setRestaurants] = useState<CatalogRestaurant[]>([]);
  const [restaurantId, setRestaurantId] = useState('');
  const [menuItems, setMenuItems] = useState<CatalogMenuItem[]>([]);
  const [items, setItems] = useState<CreateOrderItem[]>([]);
  const [restaurantsLoading, setRestaurantsLoading] = useState(true);
  const [menuLoading, setMenuLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [line1, setLine1] = useState('');
  const [city, setCity] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [locating, setLocating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState<CreateOrderResponse | null>(null);
  const pendingKey = useRef<{ fingerprint: string; key: string } | null>(null);

  const canCreate = sessionConfigured && session.role === 'customer';
  const selectedItems = useMemo(
    () =>
      items.flatMap((item) => {
        const catalogueItem = menuItems.find((menuItem) => menuItem.id === item.menu_item_id);
        return catalogueItem ? [{ ...item, catalogueItem }] : [];
      }),
    [items, menuItems],
  );
  const estimatedTotal = selectedItems.reduce(
    (total, item) => total + item.catalogueItem.price * item.quantity,
    0,
  );
  const currency = selectedItems[0]?.catalogueItem.currency ?? 'INR';

  useEffect(() => {
    let active = true;
    setRestaurantsLoading(true);
    setCatalogError('');
    request<{ restaurants: CatalogRestaurant[] }>('/api/catalog/restaurants')
      .then((result) => {
        if (active) setRestaurants(result.restaurants);
      })
      .catch((caught) => {
        if (active) {
          setCatalogError(caught instanceof Error ? caught.message : 'Restaurant catalogue is unavailable.');
        }
      })
      .finally(() => {
        if (active) setRestaurantsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [request]);

  useEffect(() => {
    if (!restaurantId) {
      setMenuItems([]);
      setItems([]);
      return;
    }

    let active = true;
    setMenuLoading(true);
    setCatalogError('');
    setMenuItems([]);
    setItems([]);
    pendingKey.current = null;

    request<{ restaurant: { id: string; name: string; city: string }; items: CatalogMenuItem[] }>(
      '/api/catalog/restaurants/' + encodeURIComponent(restaurantId) + '/menu',
    )
      .then((result) => {
        if (active) setMenuItems(result.items);
      })
      .catch((caught) => {
        if (active) {
          setCatalogError(caught instanceof Error ? caught.message : 'This restaurant menu is unavailable.');
        }
      })
      .finally(() => {
        if (active) setMenuLoading(false);
      });

    return () => {
      active = false;
    };
  }, [restaurantId, request]);

  function addItem(menuItem: CatalogMenuItem) {
    setError('');
    const alreadySelected = items.find((item) => item.menu_item_id === menuItem.id);
    const selectedCurrency = selectedItems[0]?.catalogueItem.currency;
    if (selectedCurrency && selectedCurrency !== menuItem.currency) {
      setError('A single order must use one currency. Choose items with the same currency.');
      return;
    }
    setItems((current) =>
      alreadySelected
        ? current.map((item) =>
            item.menu_item_id === menuItem.id ? { ...item, quantity: Math.min(100, item.quantity + 1) } : item,
          )
        : [...current, { menu_item_id: menuItem.id, quantity: 1 }],
    );
    pendingKey.current = null;
  }

  function updateQuantity(menuItemId: string, quantity: number) {
    setItems((current) =>
      quantity <= 0
        ? current.filter((item) => item.menu_item_id !== menuItemId)
        : current.map((item) =>
            item.menu_item_id === menuItemId ? { ...item, quantity: Math.min(100, quantity) } : item,
          ),
    );
    pendingKey.current = null;
  }

  function locateDeliveryAddress() {
    if (!navigator.geolocation) {
      setError('Geolocation is not available in this browser.');
      return;
    }
    setLocating(true);
    setError('');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLat(position.coords.latitude.toFixed(6));
        setLng(position.coords.longitude.toFixed(6));
        setLocating(false);
      },
      (geoError) => {
        setError(geoError.message || 'Location permission was not granted.');
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 },
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setReceipt(null);

    const parsedLat = Number(lat);
    const parsedLng = Number(lng);
    const payload: CreateOrderInput = {
      restaurant_id: restaurantId,
      items: items.map((item) => ({
        menu_item_id: item.menu_item_id,
        quantity: Number(item.quantity),
      })),
      delivery_address: {
        line1: line1.trim(),
        city: city.trim(),
        postal_code: postalCode.trim(),
        lat: parsedLat,
        lng: parsedLng,
      },
    };

    if (!payload.restaurant_id) {
      setError('Choose a restaurant before placing the order.');
      return;
    }
    if (payload.items.length === 0) {
      setError('Add at least one available menu item.');
      return;
    }
    if (!Number.isFinite(parsedLat) || parsedLat < -90 || parsedLat > 90) {
      setError('Enter a valid latitude between -90 and 90.');
      return;
    }
    if (!Number.isFinite(parsedLng) || parsedLng < -180 || parsedLng > 180) {
      setError('Enter a valid longitude between -180 and 180.');
      return;
    }
    if (payload.items.some((item) => !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 100)) {
      setError('Each menu item quantity must be between 1 and 100.');
      return;
    }

    const fingerprint = JSON.stringify(payload);
    const idempotencyKey =
      pendingKey.current?.fingerprint === fingerprint
        ? pendingKey.current.key
        : createIdempotencyKey();
    pendingKey.current = { fingerprint, key: idempotencyKey };

    setSubmitting(true);
    try {
      const result = await request<CreateOrderResponse>('/api/orders', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify(payload),
      });
      setReceipt(result);
      pendingKey.current = null;
      setItems([]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The order could not be created.');
      // Preserve the key only for an identical retry after an uncertain network outcome.
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="tool-panel create-order-panel">
      <div className="tool-panel-heading">
        <span className="tool-icon tool-icon-amber"><ShoppingBag size={19} /></span>
        <div>
          <span className="eyebrow">CUSTOMER WORKFLOW</span>
          <h2>Build an order</h2>
          <p>Browse active restaurants and available menu items from the live backend catalogue.</p>
        </div>
      </div>

      {!canCreate && (
        <div className="inline-notice">
          <ShieldCheck size={17} />
          <span>Catalogue browsing is public. Placing an order requires an existing <strong>customer</strong> actor ID and bearer token using Connect API.</span>
        </div>
      )}

      <form className="create-order-form" onSubmit={submit}>
        <label className="form-field form-field-full">
          Choose a restaurant
          <span className="select-wrap">
            <Store size={17} />
            <select
              value={restaurantId}
              onChange={(event) => {
                setRestaurantId(event.target.value);
                setReceipt(null);
                setError('');
              }}
              required
              disabled={restaurantsLoading || submitting || restaurants.length === 0}
            >
              <option value="">
                {restaurantsLoading ? 'Loading restaurants…' : restaurants.length ? 'Select a restaurant' : 'No active restaurants found'}
              </option>
              {restaurants.map((restaurant) => (
                <option key={restaurant.id} value={restaurant.id}>
                  {restaurant.name} · {restaurant.city}
                </option>
              ))}
            </select>
          </span>
        </label>

        {catalogError && <p className="form-feedback is-error" role="alert">{catalogError}</p>}

        <div className="catalogue-menu-heading">
          <div><span className="eyebrow">FRESH FROM THE KITCHEN</span><strong>Available menu</strong></div>
          {menuLoading && <span className="loading-inline"><LoaderCircle size={14} className="spin" /> Loading menu</span>}
        </div>

        {!restaurantId && !restaurantsLoading && (
          <div className="catalogue-empty"><Store size={22} /><strong>Choose a restaurant first</strong><span>The available menu is loaded directly from the database.</span></div>
        )}
        {restaurantId && !menuLoading && menuItems.length === 0 && !catalogError && (
          <div className="catalogue-empty"><ShoppingBag size={22} /><strong>No available items</strong><span>This restaurant currently has no available menu items.</span></div>
        )}
        {menuItems.length > 0 && (
          <div className="catalogue-menu-grid">
            {menuItems.map((menuItem) => {
              const quantity = items.find((item) => item.menu_item_id === menuItem.id)?.quantity ?? 0;
              return (
                <article className={'catalogue-menu-item' + (quantity > 0 ? ' is-selected' : '')} key={menuItem.id}>
                  <div className="catalogue-item-info">
                    <strong>{menuItem.name}</strong>
                    {menuItem.description && <small>{menuItem.description}</small>}
                    <span>{menuItem.currency} {menuItem.price.toFixed(2)}</span>
                  </div>
                  {quantity > 0 ? (
                    <div className="catalogue-quantity">
                      <button type="button" aria-label={'Remove one ' + menuItem.name} onClick={() => updateQuantity(menuItem.id, quantity - 1)} disabled={submitting}><Minus size={13} /></button>
                      <b>{quantity}</b>
                      <button type="button" aria-label={'Add one ' + menuItem.name} onClick={() => updateQuantity(menuItem.id, quantity + 1)} disabled={submitting || quantity >= 100}><Plus size={13} /></button>
                    </div>
                  ) : (
                    <button className="button button-outline button-small" type="button" onClick={() => addItem(menuItem)} disabled={submitting}>Add <Plus size={13} /></button>
                  )}
                </article>
              );
            })}
          </div>
        )}

        <div className="catalogue-cart-summary">
          <div><span className="eyebrow">YOUR ORDER</span><strong>{items.reduce((sum, item) => sum + item.quantity, 0)} items selected</strong></div>
          <strong>{currency} {estimatedTotal.toFixed(2)}</strong>
        </div>

        <div className="create-order-section-label">DELIVERY ADDRESS</div>
        <label className="form-field form-field-full">
          Address line
          <input value={line1} onChange={(event) => setLine1(event.target.value)} placeholder="House, street, building" required maxLength={200} disabled={!canCreate || submitting} />
        </label>
        <div className="form-row create-order-address-row">
          <label>
            City
            <input value={city} onChange={(event) => setCity(event.target.value)} placeholder="City" required maxLength={100} disabled={!canCreate || submitting} />
          </label>
          <label>
            Postal code
            <input value={postalCode} onChange={(event) => setPostalCode(event.target.value)} placeholder="Postal code" required maxLength={20} disabled={!canCreate || submitting} />
          </label>
        </div>
        <div className="form-row create-order-address-row">
          <label>
            Latitude
            <input inputMode="decimal" value={lat} onChange={(event) => setLat(event.target.value)} placeholder="28.6139" required disabled={!canCreate || submitting} />
          </label>
          <label>
            Longitude
            <input inputMode="decimal" value={lng} onChange={(event) => setLng(event.target.value)} placeholder="77.2090" required disabled={!canCreate || submitting} />
          </label>
        </div>
        <button className="button button-quiet button-small" type="button" onClick={locateDeliveryAddress} disabled={!canCreate || locating || submitting}>
          {locating ? <LoaderCircle size={15} className="spin" /> : <MapPin size={15} />}
          Use my current coordinates
        </button>

        {error && <p className="form-feedback is-error" role="alert">{error}</p>}

        <div className="create-order-footer">
          <p>Estimate from the catalogue. Final price and item availability are revalidated by the backend at checkout.</p>
          <button className="button button-primary" type="submit" disabled={!canCreate || submitting || !restaurantId || items.length === 0}>
            {submitting ? <LoaderCircle size={16} className="spin" /> : <ArrowRight size={16} />}
            {submitting ? 'Submitting order' : 'Place order'}
          </button>
        </div>
      </form>

      {receipt && (
        <div className="created-order-receipt" role="status">
          <CheckCircle2 size={21} />
          <div>
            <strong>Order created</strong>
            <span className="mono">{receipt.id}</span>
            <small>{receipt.currency} {Number(receipt.total).toFixed(2)} · {receipt.status}</small>
            <small>Payment is PENDING. Restaurant acceptance is blocked until the signed payment webhook confirms success.</small>
          </div>
        </div>
      )}
    </section>
  );
}
