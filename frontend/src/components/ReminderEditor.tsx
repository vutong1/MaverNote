'use client';

import { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Reminder, ReminderType } from '@/types';
import { X, Bell, Clock, CalendarDays, MapPin, Repeat, Plus, Trash2 } from 'lucide-react';

interface ReminderEditorProps {
  reminders: Reminder[];
  onSave: (reminders: Reminder[]) => void;
  onClose: () => void;
  anchorEl?: HTMLElement | null;
}

export default function ReminderEditor({ reminders, onSave, onClose, anchorEl }: ReminderEditorProps) {
  const [draft, setDraft] = useState<Reminder[]>([...reminders]);
  
  const [openAdd, setOpenAdd] = useState(false);
  const [addType, setAddType] = useState<ReminderType>('absolute');
  
  // States for adding
  const [relOffset, setRelOffset] = useState<number>(60); // 60 mins before
  const [absDate, setAbsDate] = useState('');
  const [absTime, setAbsTime] = useState('');

  const [locPlace, setLocPlace] = useState('');
  const [locTrigger, setLocTrigger] = useState<'arrive' | 'leave'>('arrive');
  const [locLat, setLocLat] = useState<number | null>(null);
  const [locLng, setLocLng] = useState<number | null>(null);
  const [locRadius, setLocRadius] = useState<number>(200);
  const [geoHint, setGeoHint] = useState('');

  const [nagInterval, setNagInterval] = useState<number>(10);

  const addReminder = () => {
    const newRem: Reminder = { id: crypto.randomUUID(), type: addType };
    if (addType === 'relative') {
      newRem.offsetMinutes = relOffset;
    } else if (addType === 'absolute') {
      if (!absDate || !absTime) return;
      newRem.date = absDate;
      newRem.time = absTime;
    } else if (addType === 'location') {
      if (!locPlace.trim()) return;
      if (locLat == null || locLng == null) {
        setGeoHint('Use current GPS to capture coordinates for this place.');
        return;
      }
      newRem.placeName = locPlace.trim();
      newRem.trigger = locTrigger;
      newRem.lat = locLat;
      newRem.lng = locLng;
      newRem.radiusMeters = Math.max(30, locRadius || 200);
    } else if (addType === 'nagging') {
      newRem.intervalMinutes = nagInterval;
    }
    
    setDraft([...draft, newRem]);
    setOpenAdd(false);
  };

  const removeReminder = (id: string) => {
    setDraft(draft.filter(r => r.id !== id));
  };

  const handleSave = () => {
    const withIds = draft.map((r) => ({
      ...r,
      id: r.id && String(r.id).trim() ? String(r.id).trim() : crypto.randomUUID(),
    }));
    onSave(withIds);
    onClose();
  };

  const captureLocGps = () => {
    if (!('geolocation' in navigator)) {
      setGeoHint('Geolocation is not available in this browser.');
      return;
    }
    setGeoHint('Locating…');
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocLat(p.coords.latitude);
        setLocLng(p.coords.longitude);
        setGeoHint('GPS saved for this reminder.');
      },
      () => setGeoHint('Location permission denied or timeout — allow access for this site.'),
      { enableHighAccuracy: false, maximumAge: 0, timeout: 12000 },
    );
  };

  // Positioning
  const pos = (() => {
    if (!anchorEl) return { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' };
    const r = anchorEl.getBoundingClientRect();
    return { top: Math.min(r.bottom + 8, window.innerHeight - 300), left: Math.min(r.left, window.innerWidth - 320) };
  })();

  const formatOffset = (mins: number) => {
    if (mins < 60) return `${mins} mins before`;
    if (mins === 60) return `1 hour before`;
    if (mins < 1440) return `${Math.floor(mins/60)} hours before`;
    return `${Math.floor(mins/1440)} days before`;
  };

  return createPortal(
    <>
      <div className="fixed inset-0 z-[100] bg-black/20" onClick={onClose} />
      <div 
        className="fixed z-[105] w-80 bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-xl shadow-2xl flex flex-col overflow-hidden"
        style={anchorEl ? pos : { ...pos, maxHeight: '80vh' }}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-color)] bg-[var(--sidebar-hover)]">
          <div className="flex items-center gap-2 text-mav-primary font-semibold text-[13px]">
            <Bell size={14} className="text-[var(--primary)]" />
            Reminders
          </div>
          <button type="button" onClick={onClose} className="p-1 hover:bg-gray-200/50 rounded-lg text-gray-500">
            <X size={14} />
          </button>
        </div>

        <div className="p-3 max-h-[300px] overflow-y-auto">
          {draft.length === 0 ? (
            <p className="text-xs text-mav-tertiary text-center py-4">No reminders set.</p>
          ) : (
            <div className="space-y-2 mb-4">
              {draft.map(r => (
                <div key={r.id} className="flex items-center justify-between p-2 rounded-lg border border-[var(--border-color)] bg-[var(--background)]">
                  <div className="flex items-center gap-2 text-xs text-mav-primary">
                    {r.type === 'absolute' && <CalendarDays size={12} className="text-blue-500" />}
                    {r.type === 'relative' && <Clock size={12} className="text-orange-500" />}
                    {r.type === 'location' && <MapPin size={12} className="text-green-500" />}
                    {r.type === 'nagging' && <Repeat size={12} className="text-red-500" />}
                    
                    <span>
                      {r.type === 'relative' && formatOffset(r.offsetMinutes || 0)}
                      {r.type === 'absolute' && `${r.date} at ${r.time}`}
                      {r.type === 'location' &&
                        `${r.trigger === 'arrive' ? 'Arriving at' : 'Leaving'} ${r.placeName}${
                          typeof r.lat === 'number' && typeof r.lng === 'number'
                            ? ` · ${r.radiusMeters ?? 200}m radius`
                            : ' (needs GPS)'
                        }`}
                      {r.type === 'nagging' && `Nag every ${r.intervalMinutes} mins until done`}
                    </span>
                  </div>
                  <button type="button" onClick={() => removeReminder(r.id)} className="p-1 text-red-400 hover:text-red-500 hover:bg-red-50 rounded">
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {openAdd ? (
            <div className="p-3 rounded-lg border border-blue-200 bg-blue-50/30 space-y-3">
              <select
                value={addType}
                onChange={(e) => {
                  const t = e.target.value as ReminderType;
                  setAddType(t);
                  if (t === 'location') {
                    setLocLat(null);
                    setLocLng(null);
                    setGeoHint('');
                  }
                }}
                className="w-full text-xs p-1.5 rounded border border-[var(--border-color)] bg-[var(--background)] text-mav-primary"
              >
                <option value="relative">Before task deadline</option>
                <option value="absolute">Specific date & time</option>
                <option value="location">Location-based</option>
                <option value="nagging">Persistent (nagging)</option>
              </select>

              {addType === 'relative' && (
                <select 
                  value={relOffset}
                  onChange={e => setRelOffset(Number(e.target.value))}
                  className="w-full text-xs p-1.5 rounded border border-[var(--border-color)] bg-[var(--background)] text-mav-primary"
                >
                  <option value={5}>5 mins before</option>
                  <option value={10}>10 mins before</option>
                  <option value={30}>30 mins before</option>
                  <option value={60}>1 hour before</option>
                  <option value={1440}>1 day before</option>
                </select>
              )}

              {addType === 'absolute' && (
                <div className="flex gap-2">
                  <input 
                    type="date" 
                    value={absDate}
                    onChange={e => setAbsDate(e.target.value)}
                    className="flex-1 text-xs p-1.5 rounded border border-[var(--border-color)] bg-[var(--background)] text-mav-primary"
                  />
                  <input 
                    type="time" 
                    value={absTime}
                    onChange={e => setAbsTime(e.target.value)}
                    className="w-24 text-xs p-1.5 rounded border border-[var(--border-color)] bg-[var(--background)] text-mav-primary"
                  />
                </div>
              )}

              {addType === 'location' && (
                <div className="space-y-2">
                  <input
                    type="text"
                    placeholder="Label this place (e.g. Office)"
                    value={locPlace}
                    onChange={(e) => setLocPlace(e.target.value)}
                    className="w-full text-xs p-1.5 rounded border border-[var(--border-color)] bg-[var(--background)] text-mav-primary focus:ring-1"
                  />
                  <div className="flex gap-2 items-center flex-wrap">
                    <button
                      type="button"
                      onClick={() => captureLocGps()}
                      className="text-xs py-1.5 px-2 rounded border border-[var(--border-color)] bg-[var(--sidebar-hover)] text-mav-primary font-medium"
                    >
                      Use current GPS
                    </button>
                    <label className="text-[11px] text-mav-secondary flex items-center gap-1">
                      Radius (m)
                      <input
                        type="number"
                        min={30}
                        max={5000}
                        value={locRadius}
                        onChange={(e) => setLocRadius(Number(e.target.value) || 200)}
                        className="w-16 px-1 py-0.5 rounded border border-[var(--border-color)] bg-[var(--background)] text-mav-primary"
                      />
                    </label>
                  </div>
                  {geoHint && <p className="text-[10px] text-mav-tertiary">{geoHint}</p>}
                  {locLat != null && locLng != null && (
                    <p className="text-[10px] font-mono text-mav-secondary">
                      {locLat.toFixed(5)}, {locLng.toFixed(5)}
                    </p>
                  )}
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setLocTrigger('arrive')} className={`flex-1 text-xs py-1 rounded border ${locTrigger === 'arrive' ? 'bg-[var(--primary)] text-white border-[var(--primary)]' : 'border-[var(--border-color)] text-mav-secondary'}`}>Arrive</button>
                    <button type="button" onClick={() => setLocTrigger('leave')} className={`flex-1 text-xs py-1 rounded border ${locTrigger === 'leave' ? 'bg-[var(--primary)] text-white border-[var(--primary)]' : 'border-[var(--border-color)] text-mav-secondary'}`}>Leave</button>
                  </div>
                </div>
              )}

              {addType === 'nagging' && (
                <div className="space-y-2">
                  <p className="text-[11px] text-mav-tertiary italic">Repeats until task is completed.</p>
                  <select 
                    value={nagInterval}
                    onChange={e => setNagInterval(Number(e.target.value))}
                    className="w-full text-xs p-1.5 rounded border border-[var(--border-color)] bg-[var(--background)] text-mav-primary"
                  >
                    <option value={5}>Every 5 mins</option>
                    <option value={10}>Every 10 mins</option>
                    <option value={30}>Every 30 mins</option>
                    <option value={60}>Every 1 hour</option>
                    <option value={120}>Every 2 hours</option>
                    <option value={180}>Every 3 hours</option>
                  </select>
                </div>
              )}

              <div className="flex gap-2 justify-end pt-2">
                <button type="button" onClick={() => setOpenAdd(false)} className="px-2 py-1 text-xs font-medium text-mav-secondary">Cancel</button>
                <button type="button" onClick={addReminder} className="px-3 py-1 rounded bg-[var(--primary)] text-white text-xs font-medium">Add</button>
              </div>
            </div>
          ) : (
            <button 
              type="button" 
              onClick={() => setOpenAdd(true)}
              className="w-full flex items-center gap-2 px-2 py-2 rounded text-xs font-medium text-mav-secondary hover:bg-[var(--sidebar-hover)] hover:text-[var(--primary)] transition-colors"
            >
              <Plus size={13} />
              Add Reminder
            </button>
          )}
        </div>

        <div className="p-3 border-t border-[var(--border-color)] flex justify-end gap-2 bg-[var(--background)]">
          <button type="button" onClick={onClose} className="px-3 py-1.5 text-xs font-medium text-mav-secondary hover:bg-[var(--sidebar-hover)] rounded-lg">Cancel</button>
          <button type="button" onClick={handleSave} className="px-3 py-1.5 text-xs font-semibold text-white bg-[var(--primary)] hover:opacity-90 rounded-lg">Save Config</button>
        </div>
      </div>
    </>,
    document.body
  );
}
