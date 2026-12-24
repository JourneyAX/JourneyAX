'use client';
import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Search,
  CheckCircle2,
  Boxes,
  FilePenLine,
  ClipboardCheck,
  Send,
  X,
} from 'lucide-react';
import { authedFetch } from '../lib/authed-fetch';
import { missing, states, type Product, type Copy, type State } from '../lib/pim';
import styles from './PimWorkspace.module.css';

type Queue = {
  items: Product[];
  more: boolean;
  counts: Record<State, number>;
  actor: string;
  edit: boolean;
  review: boolean;
};
const stages = [
  { code: 'draft', icon: Boxes, label: 'ERP imports' },
  { code: 'returned', icon: FilePenLine, label: 'Needs changes' },
  { code: 'review', icon: ClipboardCheck, label: 'In review' },
  { code: 'approved', icon: Send, label: 'Approved' },
] as const;
export function PimWorkspace({ projectId, close }: { projectId: string; close: () => void }) {
  const [queue, setQueue] = useState<Queue>();
  const [filter, setFilter] = useState<State>();
  const [selection, select] = useState<Product>();
  const [copy, setCopy] = useState<Copy>({ name: '', description: '', category: '' });
  const [search, setSearch] = useState(''),
    [pages, setPages] = useState<string[]>([]);
  const [reason, setReason] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [refresh, reload] = useState(0);
  const api = '/api/pim?projectId=' + encodeURIComponent(projectId);
  useEffect(() => {
    const cancel = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await authedFetch(
          api + '&' + new URLSearchParams({ q: search, state: filter || '', after: pages.at(-1) || '' }),
          { signal: cancel.signal, cache: 'no-store' }
        );
        const result = await res.json();
        if (!res.ok) throw Error(result.error);
        if (!cancel.signal.aborted) setQueue(result);
      } catch (e) {
        if (!cancel.signal.aborted) setError((e as Error).message);
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      cancel.abort();
    };
  }, [api, filter, search, pages, refresh]);
  function open(row: Product) {
    select(row);
    setReason('');
    setError('');
    setCopy({ name: row.name, category: row.category, description: row.description });
  }
  async function submit(action: string) {
    if (!selection || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await authedFetch(api, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, copy, reason, sku: selection.sku, revision: selection.revision }),
      });
      if (!res.ok) throw Error((await res.json()).error);
      select(undefined);
      reload((x) => x + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const editable = queue?.edit && selection && ['draft', 'returned'].includes(selection.status);
  const review =
    queue?.review && selection?.status === 'review' && queue.actor.toLowerCase() !== selection.editor;
  const reset = () => {
    setPages([]);
    setQueue(undefined);
    setError('');
    select(undefined);
  };
  const count = states.reduce((sum, k) => sum + (queue?.counts[k] || 0), 0);
  return (
    <section className={styles.pim}>
      <button className="btn" onClick={close}>
        <ArrowLeft size={14} /> Catalogue
      </button>
      <header>
        <div>
          <h1 className="pageh">JAX PIM</h1>
          <p>Product information · DEV · Approval does not send products</p>
        </div>
        <span>
          {' '}
          SAP S/4HANA <ArrowRight size={14} /> JAX PIM <ArrowRight size={14} /> Akeneo · Salesforce
        </span>
      </header>
      <div className={styles.tiles}>
        {stages.map(({ code, label, icon: Icon }) => (
          <button
            key={code}
            aria-pressed={filter === code}
            onClick={() => {
              reset();
              setFilter(filter === code ? undefined : code);
            }}
          >
            <Icon size={19} />
            <b>{queue ? (queue.counts[code] || 0).toLocaleString() : '…'}</b>
            {label}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className={styles.layout}>
        <div className={styles.list}>
          <header>
            <label>
              <Search size={15} />
              <input
                placeholder="Find a SKU, material or name"
                aria-label="Find a product"
                value={search}
                onChange={(e) => {
                  reset();
                  setSearch(e.target.value);
                }}
              />
            </label>
            <button
              className="btn"
              onClick={() => {
                reset();
                setSearch('');
                setFilter(undefined);
                reload((x) => x + 1);
              }}
            >
              All · {count.toLocaleString()}
            </button>
          </header>
          {queue && !queue.items.length && (
            <p>{count ? 'No matching items.' : 'No ERP drafts imported yet.'}</p>
          )}
          {queue?.items.map((row) => (
            <button
              key={row.sku}
              className={styles.row}
              aria-pressed={row.sku === selection?.sku}
              onClick={() => open(row)}
              disabled={busy}
            >
              <span>
                <small>
                  {row.sku} · {row.category || 'Unclassified'}
                </small>
                <strong>{row.name || row.sourceName || row.material}</strong>
              </span>
              <span>
                {row.status}
                <small>{3 - missing(row).length}/3 complete</small>
              </span>
            </button>
          ))}
          <header>
            <button className="btn" disabled={!pages.length} onClick={() => setPages(pages.slice(0, -1))}>
              Previous
            </button>
            <button
              className="btn"
              disabled={!queue?.more}
              onClick={() =>
                queue?.items.length && setPages([...pages, queue.items[queue.items.length - 1].sku])
              }
            >
              Next
            </button>
          </header>
        </div>
        <div className={styles.detail}>
          {!selection ? (
            <>
              <h2>Product details</h2>
              <p>Select a product to check the ERP record, edit its content and review channel delivery.</p>
            </>
          ) : (
            <>
              <header>
                <strong>
                  {selection.material} · {selection.unit}
                </strong>
                <button aria-label="Close details" className="btn" onClick={() => select(undefined)}>
                  <X size={14} />
                </button>
              </header>
              <p>
                {selection.sourceName} · Revision {selection.revision}
              </p>
              {selection.reason && <p role="alert">{selection.reason}</p>}
              <small>{selection.path.join(' / ')}</small>
              {(['name', 'category', 'description'] as const).map((k) => (
                <label key={k}>
                  {k}
                  <textarea
                    disabled={!editable || busy}
                    value={copy[k]}
                    rows={k === 'description' ? 7 : 2}
                    onChange={(e) => setCopy({ ...copy, [k]: e.target.value })}
                  />
                </label>
              ))}
              <p>
                {missing(copy).length ? 'Missing ' + missing(copy).join(', ') : 'Required fields complete'}
              </p>
              {editable && (
                <header>
                  <button className="btn" disabled={busy} onClick={() => submit('save')}>
                    Save draft
                  </button>
                  <button
                    className="btn"
                    disabled={busy || !!missing(copy).length}
                    onClick={() => submit('submit')}
                  >
                    Submit for review
                  </button>
                </header>
              )}
              {review && (
                <>
                  <textarea
                    placeholder="Reason for returning"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                  <header>
                    <button
                      className="btn"
                      disabled={busy || !reason.trim()}
                      onClick={() => submit('return')}
                    >
                      Return
                    </button>
                    <button className="btn" disabled={busy} onClick={() => submit('approve')}>
                      <CheckCircle2 size={14} /> Approve for export
                    </button>
                  </header>
                </>
              )}
              {selection.status === 'review' && !review && <p>Awaiting independent administrator review</p>}
              <details>
                <summary>Specifications ({selection.specs.length})</summary>
                {selection.specs.map((s) => (
                  <p key={s.name}>
                    {s.name} · {s.value}
                  </p>
                ))}
              </details>
              <h3>Delivery</h3>
              {['akeneo', 'salesforce'].map((k) => (
                <p key={k}>
                  {k} · {selection.channels[k]?.status || 'Not sent'} {selection.channels[k]?.reference}
                </p>
              ))}
              <details>
                <summary>Activity</summary>
                {selection.history
                  .slice()
                  .reverse()
                  .map((e, i) => (
                    <p key={i}>
                      {e.action} · {e.actor} · {new Date(e.at).toLocaleString()}
                    </p>
                  ))}
              </details>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
