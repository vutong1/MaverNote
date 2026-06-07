'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';
import './landing.css';

/* ─── Scroll-reveal hook ──────────────────────────────────────────── */
function useReveal() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => { if (e.isIntersecting) { el.classList.add('visible'); io.unobserve(el); } },
      { threshold: 0.12 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return ref;
}

function Reveal({ children, className = '', delay = 0 }: { children: React.ReactNode; className?: string; delay?: number }) {
  const ref = useReveal();
  return (
    <div ref={ref} className={`landing-reveal ${className}`} style={{ transitionDelay: `${delay}ms` }}>
      {children}
    </div>
  );
}

/* ─── SVG Icons ───────────────────────────────────────────────────── */
const CheckIcon = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

const PlusIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
  </svg>
);

const ArrowRightIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" />
  </svg>
);

const MessageIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
  </svg>
);

const ListIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" />
  </svg>
);

const KanbanIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="3" width="18" height="18" rx="2" /><line x1="9" y1="3" x2="9" y2="21" /><line x1="15" y1="3" x2="15" y2="21" />
  </svg>
);

const TagIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" />
  </svg>
);

const SettingsIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </svg>
);

const HomeIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" />
  </svg>
);

const MoreIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="1" /><circle cx="12" cy="5" r="1" /><circle cx="12" cy="19" r="1" />
  </svg>
);

const SubtaskIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" />
  </svg>
);

const LockIcon = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="11" width="18" height="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" />
  </svg>
);

const CheckSquareIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="9 11 12 14 22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
  </svg>
);

const XIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 4l11.733 16h4.267l-11.733 -16h-4.267z" /><path d="M4 20l6.768 -6.768m2.46 -2.46l6.772 -6.772" />
  </svg>
);

/* ─── Extra Icons for Features ───────────────────────────────────── */
const CircleCheckIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="16" height="16" fill="currentColor" style={{ display: 'inline-block', flexShrink: 0, color: 'var(--landing-green)' }}>
    <path d="M224,128a96,96,0,1,1-96-96A96,96,0,0,1,224,128Z" opacity="0.2" />
    <path d="M173.66,98.34a8,8,0,0,1,0,11.32l-56,56a8,8,0,0,1-11.32,0l-24-24a8,8,0,0,1,11.32-11.32L112,148.69l50.34-50.35A8,8,0,0,1,173.66,98.34ZM232,128A104,104,0,1,1,128,24,104.11,104.11,0,0,1,232,128Zm-16,0a88,88,0,1,0-88,88A88.1,88.1,0,0,0,216,128Z" />
  </svg>
);

const ThumbsUpIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="12" height="12" fill="currentColor" style={{ display: 'inline-block', flexShrink: 0 }}>
    <path d="M234,80.12A24,24,0,0,0,216,72H160V56a40,40,0,0,0-40-40,8,8,0,0,0-7.16,4.42L75.06,96H32a16,16,0,0,0-16,16v88a16,16,0,0,0,16,16H204a24,24,0,0,0,23.82-21l12-96A24,24,0,0,0,234,80.12ZM32,112H72v88H32ZM223.94,97l-12,96a8,8,0,0,1-7.94,7H88V105.89l36.71-73.43A24,24,0,0,1,144,56V80a8,8,0,0,0,8,8h64a8,8,0,0,1,7.94,9Z" />
  </svg>
);

const DocumentIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round" strokeLinejoin="round" style={{ display: 'inline-block', flexShrink: 0 }}>
    <path d="M216,40H40A16,16,0,0,0,24,56V184a16,16,0,0,0,16,16h60.43l13.68,23.94a16,16,0,0,0,27.78,0L155.57,200H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40Zm0,144H150.93a8,8,0,0,0-7,4l-16,28-16-28a8,8,0,0,0-7-4H40V56H216Z" fill="currentColor" stroke="none" />
  </svg>
);

/* ─── Feature Visual Components ───────────────────────────────────── */
function PlanningTableVisual() {
  const rows = [
    {
      title: 'Create messaging structure',
      date: 'Mar 1 - 10',
      avatar: '/landing/iTLjczQGRrbn8igTC8WGlsKrzDk.png',
      score: '3',
    },
    {
      title: 'Compose project outline',
      date: 'Mar 5 - 15',
      avatar: '/landing/H8hcvVEBapY8RrScL76c1JgKY.png',
      score: null,
    },
    {
      title: 'Execute startup blueprint',
      date: 'Apr 12 - 15',
      avatar: '/landing/zfqFn8UXaNwg9uQ8MHYFDZIJW8.png',
      score: '4',
      docCount: '20',
    },
  ];

  return (
    <div className="landing-planning-table-container">
      <div className="landing-planning-table-header">Planning</div>
      <div className="landing-planning-table-body">
        {rows.map((row, i) => (
          <div key={i} className="landing-planning-table-row">
            <div className="landing-planning-table-left">
              <span className="landing-planning-check"><CircleCheckIcon /></span>
              <span className="landing-planning-title">{row.title}</span>
            </div>
            <div className="landing-planning-table-right">
              {row.score && (
                <span className="landing-planning-badge score">
                  <ThumbsUpIcon /> {row.score}
                </span>
              )}
              {row.docCount && (
                <span className="landing-planning-badge doc">
                  <DocumentIcon /> {row.docCount}
                </span>
              )}
              <Image src={row.avatar} alt="avatar" width={20} height={20} className="landing-planning-avatar" />
              <span className="landing-planning-date">{row.date}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function TimelineChartVisual() {
  const tasks = [
    {
      title: 'Write campaign brief',
      date: 'Mar 5 - 12',
      startOffset: '15%',
      width: '25%',
      color: '#fc8181', // red
    },
    {
      title: 'Develop messaging framework',
      date: 'Mar 10 - 20',
      startOffset: '30%',
      width: '35%',
      color: '#a68af8', // violet
    },
    {
      title: 'Create marketing materials',
      date: 'Apr 1 - 20',
      startOffset: '55%',
      width: '40%',
      color: '#fabe24', // yellow
    },
    {
      title: 'Review campaign assets',
      date: 'Apr 1 - 15',
      startOffset: '55%',
      width: '25%',
      color: '#60a5f9', // blue
    },
  ];

  return (
    <div className="landing-timeline-container">
      <div className="landing-timeline-header">
        <div className="landing-timeline-title">Timeline</div>
        <div className="landing-timeline-grid-headers">
          <span>Mar 1</span>
          <span>Mar 10</span>
          <span>Apr 1</span>
          <span>Apr 15</span>
        </div>
      </div>
      <div className="landing-timeline-body">
        {/* Grid lines */}
        <div className="landing-timeline-grid-lines">
          <div className="grid-line" style={{ left: '30%' }} />
          <div className="grid-line" style={{ left: '50%' }} />
          <div className="grid-line" style={{ left: '70%' }} />
          <div className="grid-line" style={{ left: '90%' }} />
        </div>

        {tasks.map((task, i) => (
          <div key={i} className="landing-timeline-row">
            <div className="landing-timeline-row-info">
              <span className="landing-planning-check"><CircleCheckIcon /></span>
              <span className="landing-timeline-row-title">{task.title}</span>
            </div>
            <div className="landing-timeline-track">
              <div
                className="landing-timeline-bar"
                style={{
                  left: task.startOffset,
                  width: task.width,
                  backgroundColor: task.color,
                  boxShadow: `0 0 10px ${task.color}40`,
                }}
              >
                <span className="landing-timeline-bar-label">{task.date}</span>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function WorkStagesVisual() {
  const avatarImages = [
    '/landing/r2WiR7zD0P2vUq9W2ZgEBYwYrQ.png',
    '/landing/dd62dYQNyyynWEmy6n61i7CltYc.jpg',
    '/landing/5AR5WjJxyvJ43labZsGKHxyRNaw.jpg',
  ];

  return (
    <div className="landing-stages-kanban-wrapper">
      <div className="landing-kanban" style={{ padding: 0, gap: 12 }}>
        {/* Doing */}
        <div className="landing-kanban-column" style={{ minWidth: 200, flex: 1 }}>
          <div className="landing-kanban-column-header">
            <div className="landing-kanban-column-title">Doing <span className="landing-kanban-count">2</span></div>
            <span style={{ color: 'var(--landing-text-dim)', cursor: 'pointer' }}><MoreIcon /></span>
          </div>
          <button className="landing-kanban-add">Add task <PlusIcon /></button>
          <KanbanCard
            tags={[{ label: 'Wireframer', cls: 'wireframer' }]}
            title="UI Design"
            desc="This page showing user list for this product"
            subtaskDone={1} subtaskTotal={3}
            progressColor="var(--landing-yellow)"
            avatars={avatarImages}
            overflowText="+4"
          />
        </div>

        {/* In Review */}
        <div className="landing-kanban-column" style={{ minWidth: 200, flex: 1 }}>
          <div className="landing-kanban-column-header">
            <div className="landing-kanban-column-title">In Review <span className="landing-kanban-count">2</span></div>
            <span style={{ color: 'var(--landing-text-dim)', cursor: 'pointer' }}><MoreIcon /></span>
          </div>
          <button className="landing-kanban-add">Add task <PlusIcon /></button>
          <KanbanCard
            tags={[{ label: 'Review', cls: 'review' }, { label: 'UI Design', cls: 'ui-design' }]}
            title="FAQ list"
            desc="This page showing FAQ for this product"
            subtaskDone={3} subtaskTotal={5}
            progressColor="var(--landing-blue)"
            avatars={avatarImages}
            overflowText="+4"
          />
          <KanbanCard
            tags={[{ label: 'Review', cls: 'review' }, { label: 'UI Design', cls: 'ui-design' }]}
            title="Help center"
            desc="This page showing helper center for this product"
            subtaskDone={7} subtaskTotal={8}
            progressColor="var(--landing-blue)"
            avatars={avatarImages}
            overflowText="+4"
          />
        </div>
      </div>
    </div>
  );
}

function AutomationVisual() {
  return (
    <div className="landing-automation-container">
      <div className="landing-automation-header">Automation</div>
      <div className="landing-automation-flow">
        {/* Node 1: Trigger */}
        <div className="landing-automation-node trigger">
          <div className="landing-automation-node-icon trigger">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
            </svg>
          </div>
          <div className="landing-automation-node-text">
            <span className="label">Trigger</span>
            <span className="val">Task status moves to <b>In Review</b></span>
          </div>
        </div>

        {/* Link line */}
        <div className="landing-automation-line">
          <div className="line-flow" />
        </div>

        {/* Node 2: Action */}
        <div className="landing-automation-node action">
          <div className="landing-automation-node-icon action">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
              <polyline points="22 4 12 14.01 9 11.01" />
            </svg>
          </div>
          <div className="landing-automation-node-text">
            <span className="label">Action</span>
            <span className="val">Change assignee to <b>Manager</b></span>
          </div>
        </div>
      </div>
    </div>
  );
}

function UseCaseVisual({ activeTab }: { activeTab: number }) {
  const avatarImages = [
    '/landing/r2WiR7zD0P2vUq9W2ZgEBYwYrQ.png',
    '/landing/H8hcvVEBapY8RrScL76c1JgKY.png',
    '/landing/5AR5WjJxyvJ43labZsGKHxyRNaw.jpg',
  ];

  if (activeTab === 0) {
    // Marketing Teams: Timeline view
    return (
      <div className="landing-usecase-card">
        {/* Header */}
        <div className="landing-usecase-card-header">
          <div className="landing-usecase-title-group">
            <div className="landing-usecase-icon-box">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                <line x1="16" y1="2" x2="16" y2="6" />
                <line x1="8" y1="2" x2="8" y2="6" />
                <line x1="3" y1="10" x2="21" y2="10" />
              </svg>
            </div>
            <span className="landing-usecase-title">Marketing Campaign Launch</span>
          </div>
          <div className="landing-usecase-subtabs">
            <span>List</span>
            <span>Board</span>
            <span className="active">Timeline</span>
          </div>
        </div>

        {/* Date Row */}
        <div className="landing-usecase-timeline-dates">
          <span className="month">February</span>
          <div className="dates-grid">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(d => (
              <span key={d} className={`date-num ${d > 5 ? 'hide-mobile' : ''}`}>{d}</span>
            ))}
          </div>
        </div>

        {/* Timeline Rows */}
        <div className="landing-usecase-timeline-rows">
          {/* Row 1 */}
          <div className="landing-usecase-timeline-row">
            <span className="row-label">Landing page</span>
            <div className="track-bar-container">
              <div className="track-bar purple" style={{ left: '10%', width: '40%' }}>
                <Image src={avatarImages[0]} alt="avatar" width={16} height={16} />
                <span className="bar-text">Design wireframes</span>
              </div>
            </div>
          </div>
          {/* Row 2 */}
          <div className="landing-usecase-timeline-row">
            <span className="row-label">Final edit endorsement</span>
            <div className="track-bar-container">
              <div className="track-bar orange" style={{ left: '30%', width: '40%' }}>
                <Image src={avatarImages[1]} alt="avatar" width={16} height={16} />
                <span className="bar-text">Due Feb 1</span>
              </div>
            </div>
          </div>
          {/* Row 3 */}
          <div className="landing-usecase-timeline-row">
            <span className="row-label">Final edit endorsement</span>
            <div className="track-bar-container">
              <div className="track-bar blue" style={{ left: '50%', width: '40%' }}>
                <Image src={avatarImages[2]} alt="avatar" width={16} height={16} />
                <span className="bar-text">Review content</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (activeTab === 1) {
    // IT Teams: Kanban bug/incident tracker
    return (
      <div className="landing-usecase-card">
        <div className="landing-usecase-card-header">
          <div className="landing-usecase-title-group">
            <div className="landing-usecase-icon-box alert">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                <line x1="12" y1="9" x2="12" y2="13" />
                <line x1="12" y1="17" x2="12.01" y2="17" />
              </svg>
            </div>
            <span className="landing-usecase-title">Incident Tracker</span>
          </div>
          <div className="landing-usecase-subtabs">
            <span>List</span>
            <span className="active">Board</span>
            <span>Timeline</span>
          </div>
        </div>

        <div className="landing-usecase-board-columns">
          {/* Column 1 */}
          <div className="board-col">
            <div className="board-col-header">Backlog <span className="count">1</span></div>
            <div className="board-mini-card">
              <div className="card-top">
                <span className="bug-badge red">High</span>
              </div>
              <div className="card-title">Database CPU Spike</div>
              <div className="card-footer">
                <Image src={avatarImages[2]} alt="avatar" width={16} height={16} />
              </div>
            </div>
          </div>
          {/* Column 2 */}
          <div className="board-col">
            <div className="board-col-header">In Progress <span className="count">1</span></div>
            <div className="board-mini-card active">
              <div className="card-top">
                <span className="bug-badge red">Critical</span>
              </div>
              <div className="card-title">Fix Memory Leak in API</div>
              <div className="card-footer">
                <Image src={avatarImages[0]} alt="avatar" width={16} height={16} />
              </div>
            </div>
          </div>
          {/* Column 3 */}
          <div className="board-col">
            <div className="board-col-header">Resolved <span className="count">2</span></div>
            <div className="board-mini-card completed">
              <div className="card-top">
                <span className="bug-badge green">Resolved</span>
              </div>
              <div className="card-title">Broken SSO Redirect</div>
              <div className="card-footer">
                <Image src={avatarImages[1]} alt="avatar" width={16} height={16} />
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (activeTab === 2) {
    // Operations: SOP list
    return (
      <div className="landing-usecase-card">
        <div className="landing-usecase-card-header">
          <div className="landing-usecase-title-group">
            <div className="landing-usecase-icon-box operations">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <line x1="8" y1="6" x2="21" y2="6" />
                <line x1="8" y1="12" x2="21" y2="12" />
                <line x1="8" y1="18" x2="21" y2="18" />
                <line x1="3" y1="6" x2="3.01" y2="6" />
                <line x1="3" y1="12" x2="3.01" y2="12" />
                <line x1="3" y1="18" x2="3.01" y2="18" />
              </svg>
            </div>
            <span className="landing-usecase-title">Logistics & SOP Checklist</span>
          </div>
          <div className="landing-usecase-subtabs">
            <span className="active">List</span>
            <span>Board</span>
            <span>Timeline</span>
          </div>
        </div>

        <div className="landing-usecase-list-items">
          <div className="list-item checked">
            <div className="check-box checked"><CheckIcon /></div>
            <span className="item-text">Inventory Audit Q2</span>
            <span className="progress-badge green">100%</span>
          </div>
          <div className="list-item checked">
            <div className="check-box checked"><CheckIcon /></div>
            <span className="item-text">Warehouse Safety Protocols</span>
            <span className="progress-badge green">100%</span>
          </div>
          <div className="list-item">
            <div className="check-box"><div className="loader-ring" /></div>
            <span className="item-text">Vendor SLA Re-negotiations</span>
            <span className="progress-badge yellow">45%</span>
          </div>
          <div className="list-item">
            <div className="check-box"><div className="loader-ring simple" /></div>
            <span className="item-text">Standardize Dispatch Workflows</span>
            <span className="progress-badge text-dim">15%</span>
          </div>
        </div>
      </div>
    );
  }

  // activeTab === 3 (Project / Sprint roadmap)
  return (
    <div className="landing-usecase-card">
      <div className="landing-usecase-card-header">
        <div className="landing-usecase-title-group">
          <div className="landing-usecase-icon-box project">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M12 2L2 7l10 5 10-5-10-5z" />
              <path d="M2 17l10 5 10-5" />
              <path d="M2 12l10 5 10-5" />
            </svg>
          </div>
          <span className="landing-usecase-title">Sprint Board Roadmap</span>
        </div>
        <div className="landing-usecase-subtabs">
          <span>List</span>
          <span>Board</span>
          <span className="active">Timeline</span>
        </div>
      </div>

      <div className="landing-usecase-timeline-dates">
        <span className="month">Sprint Weeks</span>
        <div className="dates-grid four-weeks">
          <span>Wk 1</span>
          <span>Wk 2</span>
          <span className="hide-mobile">Wk 3</span>
          <span className="hide-mobile">Wk 4</span>
        </div>
      </div>

      <div className="landing-usecase-timeline-rows">
        <div className="landing-usecase-timeline-row">
          <span className="row-label">Sprint Core features</span>
          <div className="track-bar-container">
            <div className="track-bar progress-style green" style={{ left: '0%', width: '60%' }}>
              <div className="progress-fill" style={{ width: '80%' }} />
              <span className="bar-text-on">80% Done</span>
            </div>
          </div>
        </div>
        <div className="landing-usecase-timeline-row">
          <span className="row-label">Integration & Testing</span>
          <div className="track-bar-container">
            <div className="track-bar progress-style yellow" style={{ left: '40%', width: '40%' }}>
              <div className="progress-fill" style={{ width: '20%' }} />
              <span className="bar-text-on">20% Done</span>
            </div>
          </div>
        </div>
        <div className="landing-usecase-timeline-row">
          <span className="row-label">Deployment & Release</span>
          <div className="track-bar-container">
            <div className="track-bar progress-style blue" style={{ left: '70%', width: '30%' }}>
              <div className="progress-fill" style={{ width: '0%' }} />
              <span className="bar-text-on">Scheduled</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function PricingSproutIcon({ active }: { active?: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 14 14" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M 14 0 L 4.535 0 L 4.535 9.333 C 4.535 11.911 6.654 14 9.268 14 L 9.268 4.667 L 14 4.667 Z" fill={active ? "var(--landing-green)" : "var(--landing-text-primary)"} />
      <path d="M 4.535 9.333 C 4.535 6.756 6.654 4.667 9.268 4.667 L 9.268 14 C 6.654 14 4.535 11.911 4.535 9.333 Z" fill={active ? "rgba(162,228,53,0.15)" : "rgba(255,255,255,0.15)"} />
      <path d="M 0 0 L 4.535 0 L 4.535 0.194 C 4.535 2.664 2.505 4.667 0 4.667 Z" fill={active ? "var(--landing-green)" : "var(--landing-text-primary)"} />
    </svg>
  );
}

function TestimonialCard({ quote, author, role, avatar }: { quote: string; author: string; role: string; avatar: string }) {
  return (
    <div className="landing-testimonial-card">
      <div className="landing-testimonial-pattern" />
      <p className="landing-testimonial-text">“{quote}”</p>
      <div className="landing-testimonial-author">
        <div className="landing-testimonial-avatar">
          <Image src={avatar} alt={author} width={36} height={36} style={{ objectFit: 'cover', borderRadius: '50%' }} />
        </div>
        <div className="landing-testimonial-info">
          <h4 className="landing-testimonial-name">{author}</h4>
          <p className="landing-testimonial-role">{role}</p>
        </div>
      </div>
    </div>
  );
}

/* ─── Kanban Card Component ───────────────────────────────────────── */
function KanbanCard({ tags, title, desc, subtaskDone, subtaskTotal, progressColor, avatars, overflowText }: {
  tags: { label: string; cls: string }[];
  title: string;
  desc: string;
  subtaskDone: number;
  subtaskTotal: number;
  progressColor: string;
  avatars: string[];
  overflowText?: string;
}) {
  return (
    <div className="landing-kanban-card">
      <div className="landing-kanban-tags">
        {tags.map((t) => (
          <span key={t.label} className={`landing-tag ${t.cls}`}>
            <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'currentColor' }} />
            {t.label}
          </span>
        ))}
        <span style={{ marginLeft: 'auto', cursor: 'pointer', color: 'var(--landing-text-dim)' }}>
          <MoreIcon />
        </span>
      </div>
      <div className="landing-kanban-card-title">{title}</div>
      <div className="landing-kanban-card-desc">{desc}</div>
      <div className="landing-kanban-card-subtask">
        <SubtaskIcon />
        <span className="landing-kanban-card-subtask-text">Sub task</span>
        <span className="landing-kanban-card-subtask-count">{subtaskDone}/{subtaskTotal}</span>
      </div>
      <div style={{ height: 3, borderRadius: 2, background: 'rgba(255,255,255,0.08)', marginBottom: 12, overflow: 'hidden' }}>
        <div style={{ width: `${(subtaskDone / subtaskTotal) * 100}%`, height: '100%', borderRadius: 2, background: progressColor }} />
      </div>
      <div className="landing-kanban-card-footer">
        <div className="landing-kanban-card-comments">
          <MessageIcon /> 12
        </div>
        <div className="landing-kanban-card-avatars">
          {avatars.map((src, i) => (
            <Image key={i} src={src} alt="avatar" width={24} height={24} style={{ borderRadius: '50%', border: '2px solid var(--landing-bg-card-hover)', marginLeft: i > 0 ? -6 : 0, objectFit: 'cover' }} />
          ))}
          {overflowText && (
            <span className="landing-kanban-card-avatar-overflow">
              {overflowText}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

/* ─── FAQ Item Component ──────────────────────────────────────────── */
function FaqItem({ question, answer }: { question: string; answer: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`landing-faq-item ${open ? 'open' : ''}`}>
      <button className="landing-faq-question" onClick={() => setOpen(!open)}>
        {question}
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
        </svg>
      </button>
      <div className="landing-faq-answer">
        <p>{answer}</p>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════ */
/*  MAIN LANDING PAGE                                                */
/* ═══════════════════════════════════════════════════════════════════ */
export default function LandingPage() {
  const { user, loading: authLoading } = useAuth();
  const { currentWorkspace, loading: wsLoading } = useWorkspace();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState(0);
  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const handleScroll = () => {
      setScrolled(window.scrollY > 20);
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  useEffect(() => {
    if (authLoading || wsLoading) return;
    if (user && currentWorkspace) {
      router.replace(getWorkspaceUrl(currentWorkspace));
    }
  }, [authLoading, wsLoading, user, currentWorkspace, router]);

  if (authLoading || wsLoading) {
    return (
      <div style={{ display: 'flex', height: '100vh', alignItems: 'center', justifyContent: 'center', background: '#09090f' }}>
        <div style={{ width: 48, height: 48, borderRadius: 14, background: '#7808ff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ width: 20, height: 20, border: '2px solid white', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 1s linear infinite' }} />
        </div>
        <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
      </div>
    );
  }

  if (user && !currentWorkspace) {
    router.replace('/workspaces');
    return null;
  }

  const avatarImages = [
    '/landing/5AR5WjJxyvJ43labZsGKHxyRNaw.jpg',
    '/landing/H8hcvVEBapY8RrScL76c1JgKY.png',
    '/landing/MERjg8hlRV3juxAX1aCaOgI9KHo.png',
    '/landing/r2WiR7zD0P2vUq9W2ZgEBYwYrQ.png',
  ];

  const testimonials = [
    {
      quote: "MaverNote has revolutionized my productivity at Tech Innovators. I get more done in less time!",
      author: "David Johnson",
      role: "Founder, Tech Innovators",
      avatar: "/landing/SiHj8IXtMQ0A70pTrI5LN5msw.jpg",
    },
    {
      quote: "I can't imagine managing my tasks at ABC Inc. without MaverNote. It's a game-changer!",
      author: "Sarah Johnson",
      role: "Project Manager, Success INC",
      avatar: "/landing/iTLjczQGRrbn8igTC8WGlsKrzDk.png",
    },
    {
      quote: "MaverNote is my go-to task manager at Tech Innovators. It keeps me organized and on track every day.",
      author: "Emily Smith",
      role: "Ceo-Founder, Tech Innovators",
      avatar: "/landing/5AR5WjJxyvJ43labZsGKHxyRNaw.jpg",
    },
    {
      quote: "I love the simplicity and power of MaverNote at Global Solutions. It's perfect for both work and personal tasks.",
      author: "Jenny Parker",
      role: "Designer, Creative Designs",
      avatar: "/landing/vO4Lehy8EUVUWZLoikaQ86PqE.jpg",
    },
    {
      quote: "MaverNote's user-friendly interface at Creative Designs makes task management a breeze. Highly recommended!",
      author: "Mark Thompson",
      role: "CEO, Global Solutions",
      avatar: "/landing/dd62dYQNyyynWEmy6n61i7CltYc.jpg",
    },
    {
      quote: "MaverNote's features are top-notch at Achieve Success Inc. It's the best tool for keeping my team on target.",
      author: "John Deo",
      role: "Founder, Carter's Boutique",
      avatar: "/landing/zfqFn8UXaNwg9uQ8MHYFDZIJW8.png",
    },
  ];

  const freeFeatures = [
    'Max 3 Workspaces',
    'Core Kanban boards (To Do, Doing, Done)',
    'Standard Notes & checklists',
    'Personal CRM (up to 20 contacts)',
    '100MB File storage',
    'Standard support',
  ];

  const proFeatures = [
    'Everything in FREE, plus:',
    'Unlimited Workspaces & Task Boards',
    'Sprints & Sprint Roadmaps',
    'Study Hub (Recall, cards, quizzes)',
    'Time Visual Analytics & heatmaps',
    'Personal Finance & Money Flow tracking',
    'Asset Management logger',
    'Life Calendar grids',
    '10GB File storage',
    'Priority support',
  ];

  const promaxFeatures = [
    'Everything in PRO, plus:',
    'Autonomous AI-Agents Org Chart',
    'You Are The CEO executive dashboard',
    'Email Automations & Alert triggers',
    'Sync Connectors (GitHub, Slack, etc.)',
    'Admin Centralized Console',
    '100GB File storage',
    'Dedicated account manager & 24/7 SLA',
  ];


  const useCaseTabs = ['Marketing teams', 'IT Teams', 'Operations', 'Project'];
  const useCaseItems = [
    [
      'Deliver impactful marketing strategies',
      'Collaborate on cross-team work for campaigns',
      'Help teams quickly refocus around shifting priorities',
      'Automate processes for approvals',
    ],
    [
      'Streamline incident management workflows',
      'Track and resolve technical debt efficiently',
      'Coordinate cross-team deployments seamlessly',
      'Automate CI/CD pipeline monitoring',
    ],
    [
      'Optimize supply chain and logistics workflows',
      'Standardize operating procedures across teams',
      'Monitor KPIs and operational metrics in real-time',
      'Reduce bottlenecks with automated task routing',
    ],
    [
      'Plan sprints and track progress with ease',
      'Visualize dependencies across workstreams',
      'Keep stakeholders aligned with real-time updates',
      'Manage resources and capacity effectively',
    ],
  ];

  return (
    <div className="landing-page">
      {/* ═══════════ NAV ═══════════ */}
      <nav className={`landing-nav ${scrolled ? 'scrolled' : ''}`}>
        <div className="landing-nav-inner">
          <Link href="/" className="landing-nav-logo" onClick={() => setMobileMenuOpen(false)}>
            <div className="landing-nav-logo-icon">
              <CheckSquareIcon />
            </div>
            MaverNote
          </Link>

          <div className="landing-nav-links">
            {['Home', 'Integrations', 'Pricing', 'Docs', 'Changelog'].map((link) => (
              <Link key={link} href={link === 'Home' ? '/' : `#${link.toLowerCase()}`} className="landing-nav-link">
                {link}
              </Link>
            ))}
          </div>

          <div className="landing-nav-actions">
            <Link href="/login" className="landing-btn-login" prefetch={false}>
              <span className="hide-mobile">Login</span>
            </Link>
            <Link href="/register" className="landing-btn-primary" prefetch={false}>
              <span className="hide-mobile">Get started free</span>
              <span className="show-mobile">Get started</span>
            </Link>
            <button 
              className={`landing-nav-hamburger ${mobileMenuOpen ? 'open' : ''}`}
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              aria-label="Toggle navigation menu"
            >
              <span></span>
              <span></span>
              <span></span>
            </button>
          </div>
        </div>

        {/* Mobile Dropdown Menu */}
        <div className={`landing-mobile-menu ${mobileMenuOpen ? 'open' : ''}`}>
          <div className="landing-mobile-menu-links">
            {['Home', 'Integrations', 'Pricing', 'Docs', 'Changelog'].map((link) => (
              <Link 
                key={link} 
                href={link === 'Home' ? '/' : `#${link.toLowerCase()}`} 
                className="landing-mobile-menu-link"
                onClick={() => setMobileMenuOpen(false)}
              >
                {link}
              </Link>
            ))}
            <div className="landing-mobile-menu-divider" />
            <Link 
              href="/login" 
              className="landing-mobile-menu-link login-link"
              onClick={() => setMobileMenuOpen(false)}
              prefetch={false}
            >
              Login
            </Link>
          </div>
        </div>
      </nav>

      {/* ═══════════ HERO ═══════════ */}
      <section className="landing-hero">
        <Reveal>
          <div className="landing-hero-badge">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2L2 7l10 5 10-5-10-5z" /><path d="M2 17l10 5 10-5" /><path d="M2 12l10 5 10-5" />
            </svg>
            Built for productivity
          </div>
        </Reveal>

        <Reveal delay={80}>
          <h1>The best platform for cross-functional work.</h1>
        </Reveal>

        <Reveal delay={160}>
          <p className="landing-hero-subtitle">
            Want better results in your organization? MaverNote helps teams get clarity, achieve greater impact, and scale to meet company goals.
          </p>
        </Reveal>

        <Reveal delay={240}>
          <div className="landing-hero-ctas">
            <Link href="/register" className="landing-btn-primary" style={{ padding: '14px 32px', fontSize: 15 }} prefetch={false}>
              Get started
            </Link>
            <Link href="/login" className="landing-btn-secondary" style={{ padding: '14px 32px', fontSize: 15 }} prefetch={false}>
              See how it works
            </Link>
          </div>
        </Reveal>
      </section>

      {/* ═══════════ APP PREVIEW — KANBAN BOARD ═══════════ */}
      <section className="landing-preview">
        <Reveal delay={300}>
          <div className="landing-preview-card">
            {/* Titlebar */}
            <div className="landing-preview-titlebar">
              <div className="landing-preview-dots">
                <span /><span /><span />
              </div>
              <div className="landing-preview-url">
                <div className="landing-preview-url-bar">
                  <LockIcon />
                  https://www.mavernote.com/workspace
                </div>
              </div>
            </div>

            {/* Header */}
            <div className="landing-preview-header">
              <div className="landing-preview-header-left">
                <div style={{ width: 28, height: 28, borderRadius: 8, background: 'var(--landing-purple)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <CheckSquareIcon />
                </div>
                <span className="project-name" style={{ fontSize: 14, fontWeight: 600, color: 'var(--landing-text-secondary)' }}>Workspace</span>
                <div className="landing-preview-tabs">
                  <span className="active">Tasks</span>
                  <span>Document</span>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span style={{ color: 'var(--landing-text-dim)', cursor: 'pointer' }}><SettingsIcon /></span>
                <div className="landing-preview-avatars">
                  {avatarImages.slice(0, 3).map((src, i) => (
                    <Image key={i} src={src} alt="user" width={28} height={28} priority style={{ borderRadius: '50%', border: '2px solid var(--landing-bg-card)', marginLeft: i > 0 ? -6 : 0, objectFit: 'cover' }} />
                  ))}
                  <span className="count">+4</span>
                </div>
                <button className="landing-preview-invite">
                  <SettingsIcon /> <span className="hide-mobile">Invite</span>
                </button>
              </div>
            </div>

            {/* Project description */}
            <div className="landing-preview-desc">
              <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 4 }}>Maily - Chrome Extension</div>
              <div style={{ fontSize: 13, color: 'var(--landing-text-dim)', lineHeight: 1.5 }}>
                This project will be create awesome product. Will running around 6 months with superfast pace working but touch with awesome visual
              </div>
            </div>

            {/* Kanban board */}
            <div className="landing-kanban-wrapper">
              {/* Sidebar */}
              <div className="landing-kanban-sidebar">
                <div className="landing-kanban-sidebar-title">MENU</div>
                <div className="landing-kanban-sidebar-item"><HomeIcon /></div>
                <div className="landing-kanban-sidebar-item"><KanbanIcon /></div>
                <div className="landing-kanban-sidebar-item"><TagIcon /></div>
                <div className="landing-kanban-sidebar-title label">Labels</div>
                <div className="landing-kanban-sidebar-labels">
                  <span style={{ width: 10, height: 10, borderRadius: '50%', background: 'var(--landing-purple)' }} />
                  <span style={{ width: 10, height: 10, borderRadius: '50%', background: 'var(--landing-green)' }} />
                  <span style={{ width: 10, height: 10, borderRadius: '50%', background: 'var(--landing-red)' }} />
                </div>
              </div>

              {/* Columns */}
              <div className="landing-kanban" style={{ flex: 1 }}>
                {/* To Do */}
                <div className="landing-kanban-column">
                  <div className="landing-kanban-column-header">
                    <div className="landing-kanban-column-title">To Do <span className="landing-kanban-count">2</span></div>
                    <span style={{ color: 'var(--landing-text-dim)', cursor: 'pointer' }}><MoreIcon /></span>
                  </div>
                  <button className="landing-kanban-add">Add task <PlusIcon /></button>
                  <KanbanCard
                    tags={[{ label: 'Review', cls: 'review' }, { label: 'Testing', cls: 'testing' }]}
                    title="Testing report"
                    desc="Reviewing dashboard menu for the maily product"
                    subtaskDone={7} subtaskTotal={12}
                    progressColor="var(--landing-red)"
                    avatars={avatarImages.slice(0, 2)}
                  />
                  <KanbanCard
                    tags={[{ label: 'Review', cls: 'review' }, { label: 'Testing', cls: 'testing' }]}
                    title="Testing dashboard"
                    desc="Reviewing dashboard menu for the maily product"
                    subtaskDone={6} subtaskTotal={12}
                    progressColor="var(--landing-red)"
                    avatars={avatarImages.slice(1, 4)}
                  />
                </div>

                {/* Doing */}
                <div className="landing-kanban-column">
                  <div className="landing-kanban-column-header">
                    <div className="landing-kanban-column-title">Doing <span className="landing-kanban-count">2</span></div>
                    <span style={{ color: 'var(--landing-text-dim)', cursor: 'pointer' }}><MoreIcon /></span>
                  </div>
                  <button className="landing-kanban-add">Add task <PlusIcon /></button>
                  <KanbanCard
                    tags={[{ label: 'Wireframer', cls: 'wireframer' }, { label: 'UI Design', cls: 'ui-design' }]}
                    title="UI Design"
                    desc="This page showing user list for this product"
                    subtaskDone={1} subtaskTotal={3}
                    progressColor="var(--landing-yellow)"
                    avatars={avatarImages.slice(0, 2)}
                  />
                </div>

                {/* In Review */}
                <div className="landing-kanban-column">
                  <div className="landing-kanban-column-header">
                    <div className="landing-kanban-column-title">In Review <span className="landing-kanban-count">2</span></div>
                    <span style={{ color: 'var(--landing-text-dim)', cursor: 'pointer' }}><MoreIcon /></span>
                  </div>
                  <button className="landing-kanban-add">Add task <PlusIcon /></button>
                  <KanbanCard
                    tags={[{ label: 'Review', cls: 'review' }, { label: 'UI Design', cls: 'ui-design' }]}
                    title="FAQ list"
                    desc="This page showing FAQ for this product"
                    subtaskDone={3} subtaskTotal={5}
                    progressColor="var(--landing-blue)"
                    avatars={avatarImages.slice(2, 4)}
                  />
                  <KanbanCard
                    tags={[{ label: 'Review', cls: 'review' }, { label: 'UI Design', cls: 'ui-design' }]}
                    title="Help center"
                    desc="This page showing helper center for this product"
                    subtaskDone={7} subtaskTotal={8}
                    progressColor="var(--landing-blue)"
                    avatars={avatarImages.slice(0, 3)}
                  />
                </div>

                {/* Done */}
                <div className="landing-kanban-column">
                  <div className="landing-kanban-column-header">
                    <div className="landing-kanban-column-title">Done <span className="landing-kanban-count">2</span></div>
                    <span style={{ color: 'var(--landing-text-dim)', cursor: 'pointer' }}><MoreIcon /></span>
                  </div>
                  <button className="landing-kanban-add">Add task <PlusIcon /></button>
                  <KanbanCard
                    tags={[{ label: 'Design system', cls: 'design-system' }]}
                    title="Foundation color"
                    desc="All about Foundation color for make the designer easy to work"
                    subtaskDone={7} subtaskTotal={12}
                    progressColor="var(--landing-green)"
                    avatars={avatarImages.slice(1, 3)}
                  />
                  <KanbanCard
                    tags={[{ label: 'Branding', cls: 'branding' }, { label: 'Visual Identity', cls: 'visual-identity' }]}
                    title="Branding"
                    desc="Branding for the brand"
                    subtaskDone={6} subtaskTotal={12}
                    progressColor="var(--landing-green)"
                    avatars={avatarImages.slice(0, 2)}
                  />
                </div>
              </div>
            </div>
          </div>
        </Reveal>
      </section>

      {/* ═══════════ SOCIAL PROOF ═══════════ */}
      <section className="landing-social-proof">
        <Reveal>
          <h3>Fueling top product teams across the globe.</h3>
          <p>Spanning innovative startups to established enterprises.</p>
        </Reveal>
        <Reveal delay={100}>
          <div className="landing-logos">
            {[
              { name: 'Agentify', icon: '🤖' },
              { name: 'Codify', icon: '◆' },
              { name: 'Identify', icon: '✳' },
              { name: 'Flexify', icon: '◻' },
              { name: 'Landify', icon: '◈' },
            ].map((logo) => (
              <div key={logo.name} className="logo-item">
                <span className="logo-icon">{logo.icon}</span>
                {logo.name}
              </div>
            ))}
          </div>
        </Reveal>
      </section>

      {/* ═══════════ FEATURE 1 — Task Management ═══════════ */}
      <section className="landing-features" id="docs">
        <Reveal>
          <div className="landing-feature-block">
            <div className="landing-feature-visual">
              <PlanningTableVisual />
            </div>
            <div className="landing-feature-text">
              <span className="landing-feature-eyebrow eyebrow-orange">Organize with Ease</span>
              <h2>Streamlined Task Management for Better Organization.</h2>
              <p>Simplify task management and delegation. Lists help teams quickly understand their tasks, determine priorities, and track deadlines.</p>
              <Link href="/register" className="landing-btn-feature" prefetch={false}>
                Get Free Trial <ArrowRightIcon />
              </Link>
            </div>
          </div>
        </Reveal>

        {/* ═══════════ FEATURE 2 — Timeline ═══════════ */}
        <Reveal>
          <div className="landing-feature-block">
            <div className="landing-feature-text">
              <span className="landing-feature-eyebrow eyebrow-red">Visual Task Progression</span>
              <h2>Work Progression and Task Visualization</h2>
              <p>Visualize Work Progression Over Time. Effectively handle dependent, overlapping, and unscheduled tasks to create dependable team plans.</p>
              <Link href="/register" className="landing-btn-feature" prefetch={false}>
                Get Free Trial <ArrowRightIcon />
              </Link>
            </div>
            <div className="landing-feature-visual">
              <TimelineChartVisual />
            </div>
          </div>
        </Reveal>

        {/* ═══════════ FEATURE 3 — Work stages ═══════════ */}
        <Reveal>
          <div className="landing-feature-block">
            <div className="landing-feature-visual">
              <WorkStagesVisual />
            </div>
            <div className="landing-feature-text">
              <span className="landing-feature-eyebrow eyebrow-green">Work stages</span>
              <h2>By defining each work stage, you can easily identify priorities and pinpoint any obstacles in progress.</h2>
              <p>Move tasks through customizable workflows that match your team&apos;s process. Get real-time visibility into blockers and bottlenecks.</p>
              <Link href="/register" className="landing-btn-feature" prefetch={false}>
                Get Free Trial <ArrowRightIcon />
              </Link>
            </div>
          </div>
        </Reveal>

        {/* ═══════════ FEATURE 4 — Automation ═══════════ */}
        <Reveal>
          <div className="landing-feature-block">
            <div className="landing-feature-text">
              <span className="landing-feature-eyebrow eyebrow-violet">Automated approvals</span>
              <h2>Automate processes for approvals</h2>
              <p>Set up automated workflows to route tasks for approval, notify stakeholders, and keep projects moving without manual intervention.</p>
              <Link href="/register" className="landing-btn-feature" prefetch={false}>
                Get Free Trial <ArrowRightIcon />
              </Link>
            </div>
            <div className="landing-feature-visual">
              <AutomationVisual />
            </div>
          </div>
        </Reveal>
      </section>

      {/* ═══════════ USE CASES ═══════════ */}
      <section className="landing-use-cases">
        <Reveal>
          <div className="landing-use-cases-header">
            <h2>Explore how teams are leveraging MaverNote.</h2>
            <p>Spanning innovative startups to established enterprises.</p>
          </div>
        </Reveal>

        <Reveal delay={100}>
          <div className="landing-tabs">
            {useCaseTabs.map((tab, i) => (
              <button key={tab} className={`landing-tab ${i === activeTab ? 'active' : ''}`} onClick={() => setActiveTab(i)}>
                {tab}
              </button>
            ))}
          </div>
        </Reveal>

        <Reveal delay={200}>
          <div className="landing-use-case-content">
            <div>
              <ul className="landing-use-case-list">
                {useCaseItems[activeTab].map((item) => (
                  <li key={item}>
                    <span className="landing-check-icon"><CheckIcon /></span>
                    {item}
                  </li>
                ))}
              </ul>
              <Link href="/register" className="landing-btn-primary" prefetch={false}>
                Get Free Trial <ArrowRightIcon />
              </Link>
            </div>
            <div className="landing-usecase-visual-wrapper">
              <UseCaseVisual activeTab={activeTab} />
            </div>
          </div>
        </Reveal>
      </section>

      {/* ═══════════ TESTIMONIALS ═══════════ */}
      <section className="landing-testimonials" id="testimonials">
        <Reveal>
          <div className="landing-testimonials-header">
            <span className="landing-feature-eyebrow eyebrow-pink-purple">OUR CUSTOMERS</span>
            <h2 className="landing-gradient-title">What people are saying</h2>
          </div>
        </Reveal>

        <Reveal delay={100}>
          <div className="landing-testimonials-grid">
            {testimonials.map((t, idx) => (
              <TestimonialCard
                key={idx}
                quote={t.quote}
                author={t.author}
                role={t.role}
                avatar={t.avatar}
              />
            ))}
          </div>
        </Reveal>
      </section>

      {/* ═══════════ PRICING ═══════════ */}
      <section className="landing-pricing" id="pricing">
        <Reveal>
          <div className="landing-pricing-header">
            <div className="landing-pricing-badge">
              <span className="landing-pricing-badge-dot" />
              TRANSPARENT PRICING
            </div>
            <h2 className="landing-gradient-title pricing-title">
              Pricing built for your scale
            </h2>
            <p className="landing-pricing-subtitle">
              Choose a plan that fits your team. Start for free, upgrade when you need to.
            </p>
          </div>
        </Reveal>

        <Reveal delay={100}>
          <div className="landing-pricing-tiers">
            {/* Free Card */}
            <div className="landing-pricing-tier-card">
              <div className="tier-header">
                <div className="tier-icon-box">
                  <PricingSproutIcon />
                </div>
                <span className="tier-eyebrow">FREE</span>
              </div>
              <div className="tier-price-row">
                <span className="price">$0</span>
                <span className="period">/ forever</span>
              </div>
              <div className="tier-included-title">What's included:</div>
              <ul className="tier-features-list">
                {freeFeatures.map((f) => (
                  <li key={f}>
                    <span className="landing-check-icon"><CheckIcon /></span>
                    {f}
                  </li>
                ))}
              </ul>
              <Link href="/register" className="landing-btn-secondary" style={{ width: '100%', justifyContent: 'center', marginTop: 'auto' }} prefetch={false}>
                Start for Free
              </Link>
            </div>

            {/* Pro Card */}
            <div className="landing-pricing-tier-card">
              <div className="tier-header">
                <div className="tier-icon-box active">
                  <PricingSproutIcon active />
                </div>
                <span className="tier-eyebrow">PRO</span>
              </div>
              <div className="tier-price-row">
                <span className="price">$9</span>
                <span className="period">/ month</span>
              </div>
              <div className="tier-included-title">What's included:</div>
              <ul className="tier-features-list">
                {proFeatures.map((f) => (
                  <li key={f}>
                    <span className={`landing-check-icon ${f.startsWith('Everything') ? '' : 'active'}`} style={{ opacity: f.startsWith('Everything') ? 0.6 : 1 }}>
                      <CheckIcon />
                    </span>
                    <span style={{ fontWeight: f.startsWith('Everything') ? 600 : 'normal', color: f.startsWith('Everything') ? 'var(--landing-text-primary)' : 'inherit' }}>
                      {f}
                    </span>
                  </li>
                ))}
              </ul>
              <Link href="/register" className="landing-btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: 'auto' }} prefetch={false}>
                Get Started
              </Link>
            </div>

            {/* Pro Max Card */}
            <div className="landing-pricing-tier-card active">
              <div className="tier-header">
                <div className="tier-icon-box active">
                  <PricingSproutIcon active />
                </div>
                <span className="tier-eyebrow">PRO MAX</span>
              </div>
              <div className="tier-price-row">
                <span className="price">$29</span>
                <span className="period">/ month</span>
              </div>
              <div className="tier-included-title">What's included:</div>
              <ul className="tier-features-list">
                {promaxFeatures.map((f) => (
                  <li key={f}>
                    <span className={`landing-check-icon ${f.startsWith('Everything') ? '' : 'active'}`} style={{ opacity: f.startsWith('Everything') ? 0.6 : 1 }}>
                      <CheckIcon />
                    </span>
                    <span style={{ fontWeight: f.startsWith('Everything') ? 600 : 'normal', color: f.startsWith('Everything') ? 'var(--landing-text-primary)' : 'inherit' }}>
                      {f}
                    </span>
                  </li>
                ))}
              </ul>
              <Link href="/register" className="landing-btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: 'auto' }} prefetch={false}>
                Get Started
              </Link>
            </div>
          </div>
        </Reveal>
      </section>

      {/* ═══════════ INTEGRATIONS ═══════════ */}
      <section className="landing-integrations" id="integrations">
        <Reveal>
          <h2>Seamlessly use your preferred tools for unified work, start to finish.</h2>
        </Reveal>

        <Reveal delay={100}>
          <div className="landing-integrations-grid">
            {[
              { name: 'Medium', icon: 'M', desc: "MaverNote's Medium integration enhances content management for seamless publishing." },
              { name: 'Patreon', icon: 'P', desc: "MaverNote's Patreon integration provides strong support for creator workflows." },
              { name: 'Slack', icon: 'S', desc: 'Effortlessly centralize team communication and boost productivity with Slack.' },
              { name: 'Notion', icon: 'N', desc: 'Customize versatile workspaces to enhance project management and collaboration.' },
              { name: 'GitHub', icon: 'G', desc: 'Join a thriving developer community for coding solutions and version control.' },
              { name: 'Discord', icon: 'D', desc: 'Get exclusive content and become a part of the MaverNote community.' },
            ].map((integration) => (
              <div key={integration.name} className="landing-integration-card">
                <div className="landing-integration-icon">{integration.icon}</div>
                <h4>{integration.name}</h4>
                <p>{integration.desc}</p>
              </div>
            ))}
          </div>
        </Reveal>
      </section>

      {/* ═══════════ FAQ ═══════════ */}
      <section className="landing-faq">
        <Reveal>
          <h2>Frequently Asked Questions</h2>
        </Reveal>
        <Reveal delay={100}>
          <div>
            <FaqItem
              question="What is MaverNote?"
              answer="MaverNote is an AI-powered task management and productivity platform designed to help teams collaborate, track projects, and achieve goals. It combines task management, document editing, financial tracking, and relationship management all in one workspace."
            />
            <FaqItem
              question="How does the free trial work?"
              answer="You can sign up and start using MaverNote for free right away. Our freemium plan includes core features. When you're ready for advanced capabilities, you can upgrade to a premium plan with no commitment."
            />
            <FaqItem
              question="Can I change my plan later?"
              answer="Absolutely! You can upgrade or downgrade your plan at any time. Changes take effect immediately, and we'll prorate your billing accordingly."
            />
            <FaqItem
              question="What is your refund policy?"
              answer="We offer a 30-day money-back guarantee on all paid plans. If you're not satisfied with MaverNote, simply contact our support team within 30 days for a full refund."
            />
            <FaqItem
              question="How do I contact support?"
              answer="You can reach our support team via email or through the in-app chat. We typically respond within 24 hours on business days. Premium plan users get priority support with faster response times."
            />
          </div>
        </Reveal>
      </section>

      {/* ═══════════ CTA / NEWSLETTER ═══════════ */}
      <section className="landing-cta">
        <Reveal>
          <h2>Get exclusive content and become a part of the MaverNote community</h2>
          <div className="landing-newsletter">
            <input type="email" placeholder="Email address" />
            <button aria-label="Subscribe">
              <ArrowRightIcon />
            </button>
          </div>
        </Reveal>
      </section>

      {/* ═══════════ FOOTER ═══════════ */}
      <footer className="landing-footer">
        <div className="landing-footer-grid">
          <div className="landing-footer-brand">
            <Link href="/" className="landing-nav-logo" style={{ marginBottom: 8 }}>
              <div className="landing-nav-logo-icon">
                <CheckSquareIcon />
              </div>
              MaverNote
            </Link>
            <p>AI-powered task management and productivity platform for teams who ship.</p>
          </div>

          <div className="landing-footer-col">
            <h5>Product</h5>
            <Link href="#integrations">Integrations</Link>
            <Link href="#pricing">Pricing</Link>
            <Link href="#docs">Docs</Link>
          </div>

          <div className="landing-footer-col">
            <h5>Company</h5>
            <Link href="#">About us</Link>
            <Link href="#">Contact</Link>
            <Link href="#">Resources</Link>
          </div>

          <div className="landing-footer-col">
            <h5>Legal</h5>
            <Link href="/privacy" prefetch={false}>DPA</Link>
            <Link href="/privacy" prefetch={false}>Privacy Policy</Link>
            <Link href="/privacy" prefetch={false}>Terms of service</Link>
          </div>
        </div>

        <div className="landing-footer-bottom">
          <p>&copy; {new Date().getFullYear()} MaverNote INC. All rights reserved.</p>
          <div className="landing-footer-socials">
            <a href="#" className="landing-footer-social" aria-label="Twitter">
              <XIcon />
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
