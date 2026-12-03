import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff, ImagePlus, Package, Pencil, Plus, Trash2, X } from 'lucide-react';
import { absMedia, api, errorText, upload } from '../../lib/api';
import { fmtMoney } from '../../lib/format';
import { toast } from '../../lib/store';
import { EmptyState, Modal, Spinner, Toggle, confirmDialog } from '../../components/ui';
import { LoadError, Loading, useLoad } from '../admin/common';
import { useBiz } from './BusinessApp';
import { parsePrice, priceInput, type Product, type Variant } from './types';

const CURRENCIES = ['EUR', 'CHF', 'USD', 'GBP', 'PLN', 'TRY'];

/** request body for POST/PUT /business/products (optional fields must be omitted, not null) */
function productBody(p: Product) {
  return {
    name: p.name.trim(),
    description: p.description,
    priceCents: p.priceCents,
    currency: p.currency,
    images: p.images,
    variants: p.variants.filter((v) => v.name.trim() && v.options.some((o) => o.label.trim())).map((v) => ({ name: v.name.trim(), options: v.options.filter((o) => o.label.trim()).map((o) => ({ label: o.label.trim(), priceDeltaCents: o.priceDeltaCents })) })),
    sku: p.sku?.trim() || undefined,
    url: p.url?.trim() || undefined,
    available: p.available,
    hidden: p.hidden,
    position: p.position,
  };
}

export default function Catalog() {
  const { businessId } = useBiz();
  const list = useLoad(() => api<Product[]>(`/business/${businessId}/catalog`), [businessId]);
  const [edit, setEdit] = useState<Product | 'new' | null>(null);
  const items = list.data ?? [];

  const save = async (p: Product) => {
    try {
      await api(`/business/products/${p.id}`, { method: 'PUT', body: productBody(p) });
      return true;
    } catch (e) {
      toast(errorText(e), 'error');
      return false;
    }
  };

  const move = async (idx: number, dir: -1 | 1) => {
    const other = idx + dir;
    if (other < 0 || other >= items.length) return;
    // normalise positions to the visible order, then swap the two neighbours
    const ordered = items.map((p, i) => ({ ...p, position: i }));
    const a = { ...ordered[idx], position: other };
    const b = { ...ordered[other], position: idx };
    const changed = ordered.filter((p, i) => p.position !== items[i].position && i !== idx && i !== other);
    await Promise.all([save(a), save(b), ...changed.map(save)]);
    list.reload();
  };

  const remove = async (p: Product) => {
    if (!(await confirmDialog(`„${p.name}“ löschen?`, 'Bestehende Bestellungen bleiben erhalten.', { danger: true, confirmLabel: 'Löschen' }))) return;
    try {
      await api(`/business/products/${p.id}`, { method: 'DELETE' });
      list.reload();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  return (
    <div className="admin-page">
      <div className="row admin-toolbar">
        <p className="small muted grow" style={{ margin: 0 }}>
          Kundschaft sieht den Katalog in deinem Profil und kann direkt im Chat bestellen. Ausgeblendete Produkte sieht nur dein Team.
        </p>
        <button className="btn small" onClick={() => setEdit('new')}>
          <Plus size={15} /> Produkt
        </button>
      </div>
      {list.error && <LoadError error={list.error} retry={list.reload} />}
      {!list.data && !list.error && <Loading />}
      {list.data && !items.length && (
        <EmptyState
          icon={<Package size={36} />}
          title="Noch keine Produkte"
          text="Lege Produkte oder Leistungen mit Bildern, Preisen und Varianten an."
          action={
            <button className="btn" onClick={() => setEdit('new')}>
              <Plus size={16} /> Erstes Produkt anlegen
            </button>
          }
        />
      )}
      <ul className={`product-list${list.loading ? ' refreshing' : ''}`}>
        {items.map((p, i) => (
          <li key={p.id} className={p.hidden ? 'hidden-product' : ''}>
            <div className="product-thumb">{p.images[0] ? <img src={absMedia(p.images[0])} alt="" loading="lazy" /> : <Package size={22} />}</div>
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="ellipsis">
                <b>{p.name}</b>
              </div>
              <div className="small">
                {fmtMoney(p.priceCents, p.currency)}
                {p.variants.length > 0 && <span className="muted"> · {p.variants.map((v) => v.name).join(', ')}</span>}
              </div>
              <div className="row" style={{ gap: 4, marginTop: 4, flexWrap: 'wrap' }}>
                {!p.available && <span className="tag warn">nicht verfügbar</span>}
                {p.hidden && <span className="tag">ausgeblendet</span>}
                {p.sku && <span className="tag">Art.-Nr. {p.sku}</span>}
              </div>
            </div>
            <div className="product-actions">
              <button className="icon-btn" disabled={i === 0} onClick={() => void move(i, -1)} aria-label={`${p.name} nach oben`} title="Nach oben">
                <ArrowUp size={17} />
              </button>
              <button className="icon-btn" disabled={i === items.length - 1} onClick={() => void move(i, 1)} aria-label={`${p.name} nach unten`} title="Nach unten">
                <ArrowDown size={17} />
              </button>
              <button className="icon-btn" onClick={async () => (await save({ ...p, hidden: !p.hidden })) && list.reload()} aria-label={p.hidden ? 'Einblenden' : 'Ausblenden'} title={p.hidden ? 'Einblenden' : 'Ausblenden'}>
                {p.hidden ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
              <button className="icon-btn" onClick={() => setEdit(p)} aria-label={`${p.name} bearbeiten`} title="Bearbeiten">
                <Pencil size={17} />
              </button>
              <button className="icon-btn" onClick={() => void remove(p)} aria-label={`${p.name} löschen`} title="Löschen">
                <Trash2 size={17} />
              </button>
            </div>
          </li>
        ))}
      </ul>
      {edit && (
        <ProductEditor
          product={edit === 'new' ? null : edit}
          position={items.length}
          defaultCurrency={items[0]?.currency ?? 'EUR'}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            list.reload();
          }}
        />
      )}
    </div>
  );
}

function ProductEditor({ product, position, defaultCurrency, onClose, onSaved }: { product: Product | null; position: number; defaultCurrency: string; onClose: () => void; onSaved: () => void }) {
  const [p, setP] = useState<Product>(
    product ?? { id: '', businessId: '', name: '', description: '', priceCents: 0, currency: defaultCurrency, images: [], variants: [], sku: null, url: null, available: true, hidden: false, position },
  );
  const [price, setPrice] = useState(product ? priceInput(product.priceCents) : '');
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const cents = parsePrice(price);
  const urlInvalid = !!p.url?.trim() && !/^https?:\/\/\S+\.\S+/.test(p.url.trim());
  const set = (patch: Partial<Product>) => setP((x) => ({ ...x, ...patch }));

  const addImages = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    try {
      for (const f of [...files].slice(0, 10 - p.images.length)) {
        if (!f.type.startsWith('image/')) continue;
        const fd = new FormData();
        fd.append('file', f);
        const r = await upload<{ url: string }>('/media/public', fd);
        setP((x) => ({ ...x, images: [...x.images, r.url].slice(0, 10) }));
      }
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const setVariant = (vi: number, v: Variant | null) => set({ variants: v ? p.variants.map((x, i) => (i === vi ? v : x)) : p.variants.filter((_, i) => i !== vi) });

  const submit = async () => {
    if (cents === null) return;
    setBusy(true);
    try {
      const body = productBody({ ...p, priceCents: cents });
      if (product) await api(`/business/products/${product.id}`, { method: 'PUT', body });
      else await api('/business/products', { body });
      toast(product ? 'Produkt gespeichert' : 'Produkt angelegt', 'success');
      onSaved();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={product ? 'Produkt bearbeiten' : 'Neues Produkt'}
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn" disabled={busy || uploading || !p.name.trim() || cents === null || urlInvalid} onClick={() => void submit()}>
            {busy && <Spinner size={16} />} Speichern
          </button>
        </>
      }
    >
      <div className="col" style={{ gap: 4 }}>
        <div className="field">
          <label htmlFor="pr-name">Name</label>
          <input id="pr-name" className="input" maxLength={120} value={p.name} onChange={(e) => set({ name: e.target.value })} autoFocus />
        </div>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="pr-price">Preis</label>
            <input id="pr-price" className="input" inputMode="decimal" placeholder="0,00" value={price} onChange={(e) => setPrice(e.target.value)} aria-invalid={!!price && cents === null} />
            {!!price && cents === null && <span className="hint danger-text">Bitte einen gültigen Preis eingeben, z. B. 12,50</span>}
          </div>
          <div className="field">
            <label htmlFor="pr-cur">Währung</label>
            <select id="pr-cur" className="select" value={p.currency} onChange={(e) => set({ currency: e.target.value })}>
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="field">
          <label htmlFor="pr-desc">Beschreibung</label>
          <textarea id="pr-desc" className="textarea" rows={3} maxLength={2000} value={p.description} onChange={(e) => set({ description: e.target.value })} />
        </div>

        <div className="field">
          <label>Bilder ({p.images.length}/10) – das erste Bild ist das Titelbild</label>
          <div className="image-strip">
            {p.images.map((src, i) => (
              <div key={src} className="image-item">
                <img src={absMedia(src)} alt={`Bild ${i + 1}`} />
                <button className="thumb-x" onClick={() => set({ images: p.images.filter((x) => x !== src) })} aria-label={`Bild ${i + 1} entfernen`}>
                  <X size={14} />
                </button>
                {i > 0 && (
                  <button className="image-cover" onClick={() => set({ images: [src, ...p.images.filter((x) => x !== src)] })}>
                    Titelbild
                  </button>
                )}
              </div>
            ))}
            {p.images.length < 10 && (
              <button className="image-add" onClick={() => fileRef.current?.click()} disabled={uploading} aria-label="Bilder hinzufügen">
                {uploading ? <Spinner size={20} /> : <ImagePlus size={22} />}
              </button>
            )}
          </div>
          <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => void addImages(e.target.files)} />
        </div>

        <div className="field">
          <label>Varianten (z. B. Größe, Farbe)</label>
          {p.variants.map((v, vi) => (
            <div key={vi} className="variant-box">
              <div className="row">
                <input className="input" placeholder="Name der Variante, z. B. Größe" maxLength={40} value={v.name} onChange={(e) => setVariant(vi, { ...v, name: e.target.value })} aria-label="Name der Variante" />
                <button className="icon-btn" onClick={() => setVariant(vi, null)} aria-label="Variante entfernen">
                  <Trash2 size={16} />
                </button>
              </div>
              {v.options.map((o, oi) => (
                <div key={oi} className="row variant-option">
                  <input
                    className="input"
                    placeholder="Option, z. B. M"
                    maxLength={40}
                    value={o.label}
                    onChange={(e) => setVariant(vi, { ...v, options: v.options.map((x, i) => (i === oi ? { ...x, label: e.target.value } : x)) })}
                    aria-label="Option"
                  />
                  <input
                    className="input small-input"
                    inputMode="decimal"
                    placeholder="Aufpreis"
                    defaultValue={o.priceDeltaCents ? priceInput(o.priceDeltaCents) : ''}
                    onBlur={(e) => {
                      const raw = e.target.value.trim();
                      const neg = raw.startsWith('-');
                      const c = parsePrice(raw.replace(/^[-+]/, '')) ?? 0;
                      setVariant(vi, { ...v, options: v.options.map((x, i) => (i === oi ? { ...x, priceDeltaCents: neg ? -c : c } : x)) });
                    }}
                    aria-label="Aufpreis"
                    style={{ width: 110 }}
                  />
                  <button className="icon-btn" onClick={() => setVariant(vi, { ...v, options: v.options.filter((_, i) => i !== oi) })} aria-label="Option entfernen">
                    <X size={16} />
                  </button>
                </div>
              ))}
              {v.options.length < 30 && (
                <button className="btn ghost small" onClick={() => setVariant(vi, { ...v, options: [...v.options, { label: '', priceDeltaCents: 0 }] })}>
                  <Plus size={14} /> Option
                </button>
              )}
            </div>
          ))}
          {p.variants.length < 5 && (
            <button className="btn secondary small" style={{ alignSelf: 'flex-start' }} onClick={() => set({ variants: [...p.variants, { name: '', options: [{ label: '', priceDeltaCents: 0 }] }] })}>
              <Plus size={14} /> Variante hinzufügen
            </button>
          )}
        </div>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="pr-sku">Artikelnummer (optional)</label>
            <input id="pr-sku" className="input" maxLength={60} value={p.sku ?? ''} onChange={(e) => set({ sku: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="pr-url">Link (optional)</label>
            <input id="pr-url" className="input" type="url" placeholder="https://…" value={p.url ?? ''} onChange={(e) => set({ url: e.target.value })} aria-invalid={urlInvalid} />
          </div>
        </div>
        <label className="setting" style={{ padding: '8px 0' }}>
          <span className="txt">
            <div>Verfügbar</div>
            <div className="sub">Nicht verfügbare Produkte werden angezeigt, können aber nicht bestellt werden.</div>
          </span>
          <Toggle on={p.available} onChange={(v) => set({ available: v })} label="Verfügbar" />
        </label>
        <label className="setting" style={{ padding: '8px 0' }}>
          <span className="txt">
            <div>Ausblenden</div>
            <div className="sub">Nur dein Team sieht das Produkt.</div>
          </span>
          <Toggle on={p.hidden} onChange={(v) => set({ hidden: v })} label="Ausblenden" />
        </label>
      </div>
    </Modal>
  );
}
