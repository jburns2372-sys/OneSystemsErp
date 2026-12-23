import { verifySession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import Link from 'next/link';
import { getUserPermissions } from '@/lib/permissions';
import { ErpModuleShell, ErpKpiStrip } from '@/components/erp';

export const dynamic = 'force-dynamic';

export default async function KnowledgeCenterPage() {
  const __session = await verifySession();
  const sessionId = __session?.id || '';
  const permissions = await getUserPermissions(sessionId);
  const [totalRecords, approvedRecords, reviewRecords] = await Promise.all([
    prisma.knowledgeRecord.count(),
    prisma.knowledgeRecord.count({ where: { status: 'Approved' } }),
    prisma.knowledgeRecord.count({ where: { status: 'For Review' } }),
  ]);

  const cards = [
    { title: 'User Manual & Guides', desc: 'Daily workflows, role responsibilities, and standard ERP procedures.', href: '/knowledge-center/manual', cta: 'Read Manual', accent: '#22d3ee' },
    { title: 'SOP Library', desc: 'Approved standard operating procedures across all construction modules.', href: '/knowledge-center/sops', cta: 'Browse SOPs', accent: '#34d399' },
    { title: 'Business Rules', desc: 'Authoritative business rules enforced alongside RBAC and validation engines.', href: '/knowledge-center/business-rules', cta: 'Manage Rules', accent: '#a78bfa' },
    { title: 'Gemini Notebooks', desc: 'Module-linked reference notebooks for project knowledge and guidance.', href: '/knowledge-center/notebooks', cta: 'Manage Notebooks', accent: '#60a5fa' },
    { title: 'AI Assistant', desc: 'Advisory ERP assistant for querying guides, projects, and documents.', href: '/knowledge-center/chat', cta: 'Open Chat', accent: '#fbbf24' },
    ...(permissions.IS_ADMIN
      ? [{ title: 'Admin AI Control Panel', desc: 'Autodiscovery, RAG keyword registry, and validation configuration.', href: '/knowledge-center/admin-center', cta: 'Open Admin Center', accent: '#f87171' }]
      : []),
  ];

  return (
    <ErpModuleShell
      title="Knowledge Center"
      subtitle="Centralized user guides, SOPs, business rules, reference notebooks, and advisory AI assistance."
      breadcrumbs={[{ label: 'Dashboard', href: '/' }, { label: 'Knowledge Center' }]}
      testId="knowledge-center-page"
    >
      <ErpKpiStrip
        items={[
          { label: 'Total Knowledge Records', value: totalRecords, accent: 'cyan' },
          { label: 'Approved Rules & SOPs', value: approvedRecords, accent: 'green' },
          { label: 'Pending Review', value: reviewRecords, accent: reviewRecords > 0 ? 'amber' : 'neutral' },
        ]}
      />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(270px, 100%), 1fr))', gap: '12px' }}>
        {cards.map((c) => (
          <Link key={c.title} href={c.href} className="erp-card" style={{ textDecoration: 'none', borderTop: `2px solid ${c.accent}`, justifyContent: 'space-between' }}>
            <div>
              <h3 style={{ margin: '0 0 6px', fontSize: '0.96rem', color: 'var(--text-primary)' }}>{c.title}</h3>
              <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>{c.desc}</p>
            </div>
            <span style={{ color: c.accent, fontSize: '0.8rem', fontWeight: 700 }}>{c.cta} →</span>
          </Link>
        ))}
      </div>
    </ErpModuleShell>
  );
}
