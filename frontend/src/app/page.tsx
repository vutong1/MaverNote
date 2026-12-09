'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight, BookOpen, CalendarDays, Check, CircleCheck, ClipboardList, Code2, Copy,
  Heart, Menu, Server, Sparkles, Target, Wallet, X,
} from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { getWorkspaceUrl, useWorkspace } from '@/lib/workspace-context';
import './landing.css';

const repoUrl = 'https://github.com/vutong1/MaverNote';
const readmeUrl = repoUrl + '#readme';
const donateUrl = 'https://paypal.me/tongnamtuanvu';

const navigation = [
  { label: 'How it works', href: '#workflow' },
  { label: 'LifeOS', href: '#lifeos' },
  { label: 'Self-host', href: '#docs' },
];

const workflow = [
  {
    name: 'Capture with AI',
    feature: 'AI Workspace',
    description: 'Write down the messy version in Notes or Documents. Give the Tasks Assistant the context and ask it to turn the launch brief into smaller tasks you can review and schedule.',
    image: 'documents',
    alt: 'The MaverNote document editor with a website launch brief and a table of checkpoints',
    icon: Sparkles,
  },
  {
    name: 'Focus on today',
    feature: 'ADHD-friendly planning',
    description: 'Use ADHD Mode to see what’s due today and what’s coming up. Then choose a short list in Focus Mode and pick one next step, like reviewing the homepage on mobile.',
    image: 'focus-mode',
    alt: 'Focus Mode showing today’s launch tasks, the next task and near-term and long-term goals',
    icon: Target,
  },
  {
    name: 'Review what’s ahead',
    feature: 'LifeOS',
    description: 'Check the calendar before committing to more launch work. Review what moved forward, reschedule what needs more time, and make room for the rest of your week.',
    image: 'calendar',
    alt: 'MaverNote’s workspace calendar with scheduled tasks for the website launch',
    icon: CalendarDays,
  },
];

const lifeAreas = [
  {
    title: 'Projects and routines',
    description: 'Organize tasks in a grid, Kanban board or calendar. Keep project documents and repeatable checklists close at hand.',
    icon: ClipboardList,
  },
  {
    title: 'Learning and goals',
    description: 'Save research notes, review flashcards and quizzes in Study, and keep longer-term goals visible in Manifest.',
    icon: BookOpen,
  },
  {
    title: 'Money and relationships',
    description: 'Track spending and savings in Finance, follow your assets, and keep a record of the people you want to stay in touch with.',
    icon: Wallet,
  },
];

const questions = [
  {
    question: 'What makes MaverNote ADHD-friendly?',
    answer: 'ADHD Mode groups tasks by when they matter. Focus Mode gives you a daily checklist and one next task to look at. You can use reminders, check off small steps and adjust the plan when your day changes.',
  },
  {
    question: 'Do I need an AI account to use MaverNote?',
    answer: 'Tasks, notes, calendars and Focus Mode work on their own. To enable AI assistants and suggestions, an administrator can add an OpenAI or Anthropic API key and choose models in AI Agents settings.',
  },
  {
    question: 'Where does my data live?',
    answer: 'When you self-host MaverNote, your workspace data lives in the database you run. When you use an AI feature, MaverNote sends the request and relevant context to the provider you configure.',
  },
  {
    question: 'How do I contribute or report a problem?',
    answer: 'Open an issue for a bug or feature request, or read the contribution guide on GitHub if you want to help with code and documentation.',
  },
];

const bankDetails = [
  { label: 'Bank', value: 'ASIA COMMERCIAL JOINT STOCK BANK' },
  { label: 'SWIFT code', value: 'ASCBVNVXXXX' },
  { label: 'Account number', value: '1690578888' },
  { label: 'Account name', value: 'TONG NAM TUAN VU' },
];

function Brand() {
  return (
    <Link href="/" className="landing-brand">
      <span className="landing-brand-icon"><CircleCheck size={19} strokeWidth={2.5} aria-hidden /></span>
      MaverNote
    </Link>
  );
}

function ProductPreview({ title, image, alt, preload = false }: {
  title: string;
  image: string;
  alt: string;
  preload?: boolean;
}) {
  return (
    <figure className="landing-product-preview">
      <figcaption className="landing-preview-caption">
        <span className="landing-preview-dot" aria-hidden />
        {title}
      </figcaption>
      <Image
        src={'/landing/' + image + '.webp'}
        alt={alt}
        width={1600}
        height={960}
        sizes="(max-width: 880px) 92vw, 720px"
        preload={preload}
      />
    </figure>
  );
}

function BankDetail({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="landing-bank-detail">
      <dt>{label}</dt>
      <dd>{value}</dd>
      <button type="button" aria-label={(copied ? 'Copied ' : 'Copy ') + label} onClick={copy}>
        {copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
      </button>
    </div>
  );
}

export default function LandingPage() {
  const { user, loading: authLoading } = useAuth();
  const { currentWorkspace, loading: wsLoading } = useWorkspace();
  const router = useRouter();
  const [activeStep, setActiveStep] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const step = workflow[activeStep];

  useEffect(() => {
    if (user && !authLoading && !wsLoading) router.replace(getWorkspaceUrl(currentWorkspace));
  }, [authLoading, currentWorkspace, router, user, wsLoading]);

  if (user) {
    return (
      <div className="landing-page landing-opening" role="status">
        Opening your workspace…
      </div>
    );
  }

  return (
    <div className="landing-page landing-home">
      <a href="#main-content" className="landing-skip">Skip to content</a>
      <header className="landing-header">
        <div className="landing-container landing-header-inner">
          <Brand />
          <nav aria-label="Main navigation" className={'landing-navigation' + (menuOpen ? ' is-open' : '')} id="landing-navigation">
            {navigation.map(({ label, href }) => (
              <a key={href} href={href} onClick={() => setMenuOpen(false)}>{label}</a>
            ))}
          </nav>
          <div className="landing-header-actions">
            <a className="landing-github-link" href={repoUrl}>GitHub</a>
            <Link href="/login" className="landing-signin" prefetch={false}>Sign in</Link>
            <button
              type="button"
              className="landing-menu-toggle"
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              aria-controls="landing-navigation"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(open => !open)}
            >
              {menuOpen ? <X size={22} aria-hidden /> : <Menu size={22} aria-hidden />}
            </button>
          </div>
        </div>
      </header>

      <main id="main-content">
        <section className="landing-container landing-hero" aria-labelledby="hero-heading">
          <div className="landing-hero-copy">
            <p className="landing-kicker">Open source · Self-hosted</p>
            <h1 id="hero-heading">An AI Workspace for the way <em>you focus.</em></h1>
            <p className="landing-hero-description">
              MaverNote brings work and everyday life into one ADHD-friendly LifeOS. Turn rough notes into tasks with AI,
              pick a manageable next step in Focus Mode, and keep your bigger plans in view.
            </p>
            <div className="landing-actions">
              <Link href="/register" prefetch={false} className="landing-button landing-button-primary">
                Get started <ArrowRight size={17} aria-hidden />
              </Link>
              <a className="landing-button landing-button-secondary" href="#workflow">See how it works</a>
            </div>
          </div>
          <div className="landing-hero-preview">
            <ProductPreview title="Focus Mode · Launch week" image={workflow[1].image} alt={workflow[1].alt} preload />
          </div>
        </section>

        <section className="landing-container landing-section landing-workflow" id="workflow" aria-labelledby="workflow-heading">
          <div className="landing-section-intro">
            <h2 id="workflow-heading">From a rough note to a plan for today</h2>
            <p>Here’s how a website launch moves through MaverNote.</p>
          </div>
          <div className="landing-workflow-grid">
            <div className="landing-workflow-steps" role="group" aria-label="Explore the workflow">
              {workflow.map(({ name, icon: Icon, feature }, index) => (
                <button
                  type="button"
                  key={name}
                  aria-pressed={activeStep === index}
                  aria-controls="landing-workflow-example"
                  onClick={() => setActiveStep(index)}
                >
                  <span className="landing-step-icon"><Icon size={20} aria-hidden /></span>
                  <span><strong>{name}</strong><small>{feature}</small></span>
                  <ArrowRight className="landing-step-arrow" size={17} aria-hidden />
                </button>
              ))}
            </div>
            <div className="landing-workflow-example" id="landing-workflow-example" aria-live="polite">
              <ProductPreview title={step.feature} image={step.image} alt={step.alt} />
              <p>{step.description}</p>
            </div>
          </div>
        </section>

        <section className="landing-container landing-section" id="lifeos" aria-labelledby="lifeos-heading">
          <div className="landing-section-intro">
            <h2 id="lifeos-heading">A LifeOS for the rest of your week, too</h2>
            <p>Use the same workspace for a shared project, a study plan or something you want to take care of at home.</p>
          </div>
          <div className="landing-life-grid">
            {lifeAreas.map(({ title, description, icon: Icon }) => (
              <article key={title} className="landing-life-card">
                <Icon size={23} aria-hidden />
                <h3>{title}</h3>
                <p>{description}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="landing-container landing-section landing-hosting" id="docs" aria-labelledby="hosting-heading">
          <div className="landing-section-intro" id="pricing">
            <h2 id="hosting-heading">Run MaverNote on your own hardware</h2>
            <p>
              MaverNote is free and open source under the MIT License. Start with local storage on your computer or use
              Docker Compose with PostgreSQL. Connect Claude or OpenAI whenever you want AI assistance.
            </p>
          </div>
          <div className="landing-host-grid">
            <article className="landing-host-card">
              <Code2 size={23} aria-hidden />
              <h3>Node.js and PGlite</h3>
              <p>Start the app locally and keep data across restarts with embedded PostgreSQL.</p>
              <a href={repoUrl + '/blob/main/README.md#run-locally-with-nodejs'} className="landing-text-link">Local setup <ArrowRight size={16} aria-hidden /></a>
            </article>
            <article className="landing-host-card">
              <Server size={23} aria-hidden />
              <h3>Docker Compose</h3>
              <p>Run the web app, API and PostgreSQL together on your own machine or server.</p>
              <a href={repoUrl + '/blob/main/README.md#run-locally-with-docker'} className="landing-text-link">Docker setup <ArrowRight size={16} aria-hidden /></a>
            </article>
          </div>
        </section>

        <section className="landing-container landing-section landing-questions" aria-labelledby="questions-heading">
          <div className="landing-section-intro">
            <h2 id="questions-heading">Common questions</h2>
          </div>
          <div>
            {questions.map(({ question, answer }) => (
              <details key={question}>
                <summary>{question}</summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="landing-container landing-section landing-support" id="donate" aria-labelledby="support-heading">
          <div>
            <h2 id="support-heading">Support MaverNote</h2>
            <p>Help cover development and hosting costs through PayPal or bank transfer.</p>
            <a href={donateUrl} className="landing-button landing-button-secondary">
              <Heart size={17} aria-hidden /> Donate via PayPal
            </a>
          </div>
          <dl className="landing-bank">
            {bankDetails.map(detail => <BankDetail key={detail.label} {...detail} />)}
          </dl>
        </section>
      </main>

      <footer className="landing-container landing-footer">
        <Brand />
        <div className="landing-footer-links">
          <a href={readmeUrl}>Documentation</a>
          <a href={repoUrl + '/issues'}>Report an issue</a>
          <a href={repoUrl + '/blob/main/CONTRIBUTING.md'}>Contribute</a>
          <Link href="/privacy">Privacy</Link>
        </div>
        <p>MIT License · Vu Tong and Quoc Le</p>
      </footer>
    </div>
  );
}
