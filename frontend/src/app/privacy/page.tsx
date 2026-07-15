import Link from 'next/link';
import { ShieldCheck, CheckSquare, Check } from 'lucide-react';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Privacy Policy — MaverNote',
  description: 'How MaverNote collects, uses, and protects your personal data in compliance with GDPR.',
};

export default function PrivacyPolicy() {
  const lastUpdated = 'April 20, 2026';

  return (
    <div className="min-h-screen" style={{ background: 'var(--background)', color: 'var(--text-primary)' }}>
      {/* Nav */}
      <header className="sticky top-0 z-50 border-b" style={{ background: 'var(--background)', borderColor: 'var(--border-color)' }}>
        <div className="max-w-6xl mx-auto px-6 h-14 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg flex items-center justify-center bg-[var(--primary)]">
              <CheckSquare className="w-4 h-4 text-white" />
            </div>
            <span className="text-[15px] font-semibold tracking-tight">MaverNote</span>
          </Link>
          <Link
            href="/login"
            className="text-[13px] font-medium px-3 py-1.5 rounded-lg transition-colors hover:bg-[var(--sidebar-hover)]"
            style={{ color: 'var(--text-secondary)' }}
          >
            Sign in
          </Link>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-6 py-16">
        {/* Header */}
        <div className="mb-12">
          <div
            className="inline-flex items-center gap-2 text-[12px] font-bold uppercase tracking-widest mb-6 px-3 py-1 rounded-full border"
            style={{ color: '#22c55e', borderColor: '#22c55e', background: 'color-mix(in srgb, #22c55e 8%, transparent)' }}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            GDPR Compliant
          </div>
          <h1 className="text-[40px] font-bold tracking-tight mb-4">Privacy Policy</h1>
          <p className="text-[15px]" style={{ color: 'var(--text-secondary)' }}>
            Last updated: {lastUpdated}
          </p>
        </div>

        <div className="prose max-w-none space-y-10" style={{ color: 'var(--text-primary)' }}>

          {/* 1. Who we are */}
          <section>
            <h2 className="text-[22px] font-bold mb-3">1. Who we are (Data Controller)</h2>
            <p className="text-[15px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              MaverNote is a personal productivity and team workspace application. For the purposes of the General Data Protection Regulation (GDPR), the data controller is the operator of this MaverNote instance.
            </p>
            <p className="text-[15px] leading-relaxed mt-3" style={{ color: 'var(--text-secondary)' }}>
              If you have any privacy-related questions or requests, you can contact us at:{' '}
              <strong style={{ color: 'var(--text-primary)' }}>privacy@mavernote.com</strong>
            </p>
          </section>

          {/* 2. What data we collect */}
          <section>
            <h2 className="text-[22px] font-bold mb-3">2. What personal data we collect</h2>
            <p className="text-[15px] leading-relaxed mb-4" style={{ color: 'var(--text-secondary)' }}>
              We follow a strict <strong style={{ color: 'var(--text-primary)' }}>data minimisation</strong> principle. We collect only what is strictly necessary to provide the service:
            </p>
            <div className="rounded-xl border overflow-hidden" style={{ borderColor: 'var(--border-color)' }}>
              <table className="w-full text-[14px]">
                <thead>
                  <tr style={{ background: 'var(--sidebar)', borderBottom: '1px solid var(--border-color)' }}>
                    <th className="text-left px-4 py-3 font-semibold">Data</th>
                    <th className="text-left px-4 py-3 font-semibold">Purpose</th>
                    <th className="text-left px-4 py-3 font-semibold">Legal basis</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    { data: 'Email address', purpose: 'Account authentication and password reset', basis: 'Contract (Art. 6(1)(b))' },
                    { data: 'Password (bcrypt hash, cost 12)', purpose: 'Account security — never stored in plain text', basis: 'Contract (Art. 6(1)(b))' },
                    { data: 'Display name (optional)', purpose: 'Personalisation within the workspace', basis: 'Contract (Art. 6(1)(b))' },
                    { data: 'IP address (temporary)', purpose: 'Brute-force and abuse prevention (rate limiting only)', basis: 'Legitimate interest (Art. 6(1)(f))' },
                    { data: 'Workspace content (tasks, docs, etc.)', purpose: 'Core service delivery — stored on your behalf', basis: 'Contract (Art. 6(1)(b))' },
                    { data: 'Notification email (optional)', purpose: 'Sending reminder emails when configured', basis: 'Consent (Art. 6(1)(a))' },
                  ].map((row, i) => (
                    <tr
                      key={i}
                      style={{
                        borderBottom: i < 5 ? '1px solid var(--border-color)' : undefined,
                        background: i % 2 === 0 ? 'var(--background)' : 'var(--sidebar)',
                      }}
                    >
                      <td className="px-4 py-3 font-medium">{row.data}</td>
                      <td className="px-4 py-3" style={{ color: 'var(--text-secondary)' }}>{row.purpose}</td>
                      <td className="px-4 py-3 text-[13px]" style={{ color: 'var(--text-tertiary)' }}>{row.basis}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* 3. What we never do */}
          <section>
            <h2 className="text-[22px] font-bold mb-3">3. What we never do</h2>
            <ul className="space-y-2">
              {[
                'We never sell, rent, or share your personal data with third parties for commercial purposes.',
                'We never use your workspace content (tasks, documents, finance data, notes) to train AI models.',
                'We never install advertising, marketing, or behavioural tracking scripts (no Google Analytics, Facebook Pixel, Mixpanel, etc.).',
                'We never store cookies for tracking or analytics — only one strictly necessary authentication cookie is set.',
                'We never send unsolicited marketing emails.',
              ].map((item, i) => (
                <li key={i} className="flex items-start gap-3 text-[15px]" style={{ color: 'var(--text-secondary)' }}>
                  <Check size={16} strokeWidth={3} className="text-[#22c55e] mt-0.5 flex-shrink-0" aria-hidden />
                  {item}
                </li>
              ))}
            </ul>
          </section>

          {/* 4. Third-party processors */}
          <section>
            <h2 className="text-[22px] font-bold mb-3">4. Third-party data processors</h2>
            <p className="text-[15px] leading-relaxed mb-4" style={{ color: 'var(--text-secondary)' }}>
              We use one third-party service to power AI features:
            </p>
            <div
              className="rounded-xl border p-5"
              style={{ borderColor: 'var(--border-color)', background: 'var(--sidebar)' }}
            >
              <div className="flex items-start gap-4">
                <div className="w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: 'color-mix(in srgb, var(--primary) 10%, transparent)', color: 'var(--primary)' }}>
                  <span className="text-[16px] font-bold">AI</span>
                </div>
                <div>
                  <h3 className="text-[16px] font-semibold mb-1">OpenAI API</h3>
                  <p className="text-[14px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    When you use AI-powered features (Quick Capture, AI Agents, Money Assistant, Relationship Insights), the relevant content of your request — such as a task description or a question — is sent to the OpenAI API to generate a response.
                  </p>
                  <p className="text-[14px] leading-relaxed mt-2" style={{ color: 'var(--text-secondary)' }}>
                    <strong style={{ color: 'var(--text-primary)' }}>Important:</strong> OpenAI does not use API data to train its models by default (subject to their{' '}
                    <a href="https://openai.com/policies/privacy-policy" target="_blank" rel="noopener noreferrer" className="text-[var(--primary)] hover:underline">Privacy Policy</a>
                    ). AI features are entirely opt-in — you are never required to use them.
                  </p>
                  <p className="text-[14px] leading-relaxed mt-2" style={{ color: 'var(--text-secondary)' }}>
                    We do not send your email address, name, or account credentials to OpenAI under any circumstances.
                  </p>
                </div>
              </div>
            </div>
            <p className="text-[14px] mt-4" style={{ color: 'var(--text-secondary)' }}>
              All other data (tasks, documents, finance data, notes) is stored exclusively on our own servers and is never forwarded to third parties.
            </p>
          </section>

          {/* 5. Cookies */}
          <section>
            <h2 className="text-[22px] font-bold mb-3">5. Cookies</h2>
            <p className="text-[15px] leading-relaxed mb-4" style={{ color: 'var(--text-secondary)' }}>
              MaverNote uses <strong style={{ color: 'var(--text-primary)' }}>exactly one cookie</strong>: a strictly necessary authentication session cookie. This cookie does not track you.
            </p>
            <div className="rounded-xl border overflow-hidden" style={{ borderColor: 'var(--border-color)' }}>
              <table className="w-full text-[14px]">
                <thead>
                  <tr style={{ background: 'var(--sidebar)', borderBottom: '1px solid var(--border-color)' }}>
                    <th className="text-left px-4 py-3 font-semibold">Name</th>
                    <th className="text-left px-4 py-3 font-semibold">Type</th>
                    <th className="text-left px-4 py-3 font-semibold">Duration</th>
                    <th className="text-left px-4 py-3 font-semibold">Purpose</th>
                  </tr>
                </thead>
                <tbody>
                  <tr style={{ background: 'var(--background)' }}>
                    <td className="px-4 py-3 font-mono text-[13px]">auth_token</td>
                    <td className="px-4 py-3" style={{ color: 'var(--text-secondary)' }}>Strictly necessary</td>
                    <td className="px-4 py-3" style={{ color: 'var(--text-secondary)' }}>7 days</td>
                    <td className="px-4 py-3" style={{ color: 'var(--text-secondary)' }}>Maintains your authenticated session. Set as HttpOnly, Secure, SameSite=Strict.</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-[14px] mt-3" style={{ color: 'var(--text-secondary)' }}>
              Under GDPR and the ePrivacy Directive, strictly necessary cookies do not require prior consent because they are essential for the service to function. No cookie consent banner is required.
            </p>
          </section>

          {/* 6. Data retention */}
          <section>
            <h2 className="text-[22px] font-bold mb-3">6. Data retention</h2>
            <ul className="space-y-2 text-[15px]" style={{ color: 'var(--text-secondary)' }}>
              <li>• Your account data is retained for as long as your account is active.</li>
              <li>• IP addresses used for rate-limiting are held in memory for a maximum of <strong style={{ color: 'var(--text-primary)' }}>30 minutes</strong> and are automatically purged.</li>
              <li>• Database backups are retained for <strong style={{ color: 'var(--text-primary)' }}>7 days</strong>, after which they are automatically deleted.</li>
              <li>• Upon account deletion, all your personal data, workspace content, tasks, documents, and comments are permanently and irreversibly deleted within the same request.</li>
            </ul>
          </section>

          {/* 7. Data security */}
          <section>
            <h2 className="text-[22px] font-bold mb-3">7. Data security</h2>
            <ul className="space-y-2 text-[15px]" style={{ color: 'var(--text-secondary)' }}>
              <li>• All connections are encrypted in transit using <strong style={{ color: 'var(--text-primary)' }}>TLS 1.3</strong>.</li>
              <li>• Passwords are hashed using <strong style={{ color: 'var(--text-primary)' }}>bcrypt with cost factor 12</strong> and are never stored in recoverable form.</li>
              <li>• Database backups are encrypted using <strong style={{ color: 'var(--text-primary)' }}>AES-256-GCM</strong> when a backup key is configured.</li>
              <li>• Authentication tokens are invalidated immediately upon password change or logout.</li>
              <li>• The API is protected by rate limiting and brute-force detection on all authentication endpoints.</li>
              <li>• Two-factor authentication (TOTP) is available for all accounts.</li>
            </ul>
          </section>

          {/* 8. Your rights */}
          <section>
            <h2 className="text-[22px] font-bold mb-3">8. Your rights under GDPR</h2>
            <p className="text-[15px] leading-relaxed mb-4" style={{ color: 'var(--text-secondary)' }}>
              As a data subject under GDPR, you have the following rights. You can exercise most of them directly within the application without contacting us:
            </p>
            <div className="grid sm:grid-cols-2 gap-4">
              {[
                { right: 'Right of access', desc: 'Download all your personal data as a JSON file from Settings → Data & Activity → Export your data.', inApp: true },
                { right: 'Right to erasure ("right to be forgotten")', desc: 'Permanently delete your account and all associated data from Settings → Data & Activity → Delete account.', inApp: true },
                { right: 'Right to rectification', desc: 'Update your email, name, and notification address at any time from Settings → Profile & Email.', inApp: true },
                { right: 'Right to data portability', desc: 'Export all your data in machine-readable JSON format from Settings → Data & Activity.', inApp: true },
                { right: 'Right to object', desc: 'You may object to processing based on legitimate interest by contacting us at privacy@mavernote.com.', inApp: false },
                { right: 'Right to lodge a complaint', desc: 'You have the right to lodge a complaint with the supervisory authority in your country of residence.', inApp: false },
              ].map((item) => (
                <div
                  key={item.right}
                  className="p-4 rounded-xl border"
                  style={{ borderColor: 'var(--border-color)', background: 'var(--sidebar)' }}
                >
                  <div className="flex items-start gap-2 mb-2">
                    <span className="font-semibold text-[14px]">{item.right}</span>
                    {item.inApp && (
                      <span
                        className="text-[10px] px-2 py-0.5 rounded-full font-semibold flex-shrink-0 mt-0.5"
                        style={{ background: 'color-mix(in srgb, #22c55e 15%, transparent)', color: '#22c55e' }}
                      >
                        In-app
                      </span>
                    )}
                  </div>
                  <p className="text-[13px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>{item.desc}</p>
                </div>
              ))}
            </div>
          </section>

          {/* 9. Changes */}
          <section>
            <h2 className="text-[22px] font-bold mb-3">9. Changes to this policy</h2>
            <p className="text-[15px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              We may update this Privacy Policy from time to time. When we do, we will update the &ldquo;Last updated&rdquo; date at the top of this page. For material changes, we will notify you via the email address associated with your account.
            </p>
          </section>

          {/* 10. Contact */}
          <section>
            <h2 className="text-[22px] font-bold mb-3">10. Contact</h2>
            <p className="text-[15px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              For any privacy-related questions, requests, or concerns, please contact us at:{' '}
              <strong style={{ color: 'var(--text-primary)' }}>privacy@mavernote.com</strong>
            </p>
          </section>
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t py-8 mt-16" style={{ borderColor: 'var(--border-color)' }}>
        <div className="max-w-3xl mx-auto px-6 flex flex-col sm:flex-row items-center justify-between gap-4">
          <Link href="/" className="flex items-center gap-2">
            <div className="w-5 h-5 rounded flex items-center justify-center bg-[var(--primary)]">
              <CheckSquare className="w-3 h-3 text-white" />
            </div>
            <span className="text-[13px] font-medium">MaverNote</span>
          </Link>
          <p className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
            &copy; {new Date().getFullYear()} MaverNote. All rights reserved.
          </p>
          <nav className="flex gap-4">
            <Link href="/privacy" className="text-[12px] font-medium" style={{ color: 'var(--primary)' }}>
              Privacy Policy
            </Link>
            <Link href="/login" className="text-[12px] transition-colors hover:text-[var(--primary)]" style={{ color: 'var(--text-tertiary)' }}>
              Login
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
