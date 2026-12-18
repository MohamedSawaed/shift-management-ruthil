import React, { useEffect, useMemo, useState } from 'react';
import { useLang } from '../i18n/LangContext';
import Avatar from './Avatar';
import { SHIFT_TYPES, shiftMeta, shiftLabel } from '../lib/shiftTypes';
import { DAY_OFF, planFor } from '../lib/workers';
import { CalendarCheck, ChevronRight, Palmtree, Search, X } from 'lucide-react';

// "Who's working today": before choosing seats, say who is on another shift
// (e.g. the evening) or off/on vacation that day. Those people leave this
// board, and the people marked for a shift are seated first when it is built.
//
// people: everyone who could work this shift (marked or not)
// onSet(unitId, value): value is a shift name, DAY_OFF, or null (free)
export default function DayPlan({ people, date, shiftName, dateLabel, onSet }) {
  const { t } = useLang();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const others = SHIFT_TYPES.filter((s) => s !== shiftName);
  const statusOf = (w) => {
    const p = planFor(w, date);
    return !p || p === shiftName ? 'here' : p;
  };

  const counts = useMemo(() => {
    const c = { here: 0, other: 0, off: 0 };
    for (const w of people) {
      const s = statusOf(w);
      if (s === 'here') c.here += 1; else if (s === DAY_OFF) c.off += 1; else c.other += 1;
    }
    return c;
  }, [people, date, shiftName]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open]);

  const q = query.trim().toLowerCase();
  const rows = people
    .filter((w) => !q || w.name.toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  const subOf = (s) => (s === 'here' ? t('dpAvailable') : s === DAY_OFF ? t('dpOffToday') : t('dpOnShift', { shift: shiftLabel(t, s) }));
  const HereIcon = shiftMeta(shiftName).icon;

  return (
    <>
      <button type="button" className="dp-bar" onClick={() => setOpen(true)}>
        <span className="dp-bar-icon"><CalendarCheck size={18} /></span>
        <span className="dp-bar-text">
          <strong>{t('dpTitle')}</strong>
          <span className="dp-bar-counts">
            <span>{t('dpCountHere', { n: counts.here })}</span>
            {counts.other > 0 && <span className="is-other">{t('dpCountOther', { n: counts.other })}</span>}
            {counts.off > 0 && <span className="is-off">{t('dpCountOff', { n: counts.off })}</span>}
          </span>
        </span>
        <ChevronRight size={18} className="flip-rtl dp-bar-go" />
      </button>

      {open && (
        <div className="sb-overlay" onClick={() => setOpen(false)}>
          <div className="sb-sheet dp-sheet" role="dialog" aria-modal="true" aria-label={t('dpTitle')} onClick={(e) => e.stopPropagation()}>
            <span className="sb-grab" aria-hidden="true" />
            <header className="sb-sheet-head">
              <div>
                <span className="sb-sheet-kicker">{dateLabel}</span>
                <h3>{t('dpTitle')}</h3>
                <p className="dp-sub">{t('dpSub', { shift: shiftLabel(t, shiftName) })}</p>
              </div>
              <button type="button" className="btn-icon" onClick={() => setOpen(false)} aria-label={t('close')}><X size={18} /></button>
            </header>

            {people.length > 7 && (
              <label className="sb-search">
                <Search size={17} />
                <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('pickSearch')} aria-label={t('pickSearch')} />
              </label>
            )}

            <div className="sb-list">
              {rows.length === 0 && <p className="sb-empty">{t('noMatch')}</p>}
              {rows.map((w) => {
                const s = statusOf(w);
                return (
                  <div key={w.id} className={`dp-row ${s !== 'here' ? 'is-away' : ''}`}>
                    <div className="dp-who">
                      <Avatar name={w.name} size="md" />
                      <span className="sb-cand-text">
                        <span className="sb-cand-name" dir="auto">{w.name}</span>
                        <span className="sb-cand-sub">{subOf(s)}</span>
                      </span>
                    </div>
                    <div className="dp-opts" role="radiogroup" aria-label={w.name}>
                      <button type="button" role="radio" aria-checked={s === 'here'} className={`dp-opt tone-${shiftMeta(shiftName).tone}`} onClick={() => s !== 'here' && onSet(w.id, null)}>
                        <HereIcon size={14} /> {t('dpHere')}
                      </button>
                      <button type="button" role="radio" aria-checked={s === DAY_OFF} className="dp-opt dp-opt-off" onClick={() => onSet(w.id, DAY_OFF)}>
                        <Palmtree size={14} /> {t('dpOff')}
                      </button>
                      {others.map((o) => {
                        const m = shiftMeta(o);
                        const Icon = m.icon;
                        return (
                          <button key={o} type="button" role="radio" aria-checked={s === o} className={`dp-opt tone-${m.tone}`} onClick={() => onSet(w.id, o)}>
                            <Icon size={14} /> {shiftLabel(t, o)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            <footer className="sb-sheet-foot">
              <button type="button" className="btn btn-primary btn-lg" onClick={() => setOpen(false)}>{t('sbDone')}</button>
            </footer>
          </div>
        </div>
      )}
    </>
  );
}
