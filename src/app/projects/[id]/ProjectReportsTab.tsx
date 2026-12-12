import { prisma } from '@/lib/prisma';
import Link from 'next/link';
import { FileBarChart2, FileSpreadsheet, ShieldCheck, ArrowRight } from 'lucide-react';

export default async function ProjectReportsTab({ projectId, actorId }: { projectId: string; actorId?: string }) {
  const [savedLayouts, boqSource] = await Promise.all([
    prisma.uboqTemplateDefinition.findMany({
      where: {
        projectId,
        isSystemPreset: false,
        ...(actorId
          ? { OR: [{ sharingScope: 'PROJECT_SHARED' }, { createdById: actorId }] }
          : { sharingScope: 'PROJECT_SHARED' }),
      },
      orderBy: [{ updatedAt: 'desc' }, { versionNumber: 'desc' }],
      take: 25,
      select: {
        id: true,
        templateName: true,
        templateCode: true,
        sharingScope: true,
        versionNumber: true,
        updatedAt: true,
      },
    }),
    prisma.uboqSourceDocument.findFirst({
      where: { projectId, documentRole: 'CONTRACT_BOQ' },
      orderBy: { createdAt: 'desc' },
      select: { id: true, fileName: true, createdAt: true },
    }),
  ]);

  const templatesHref = `/projects/${encodeURIComponent(projectId)}/uboq/templates`;
  const verificationHref = `/projects/${encodeURIComponent(projectId)}/uboq`;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '10px', fontSize: '1.5rem', color: '#fff' }}>
            <FileBarChart2 size={24} color="#38bdf8" /> Project Reports &amp; Master BOQ Templates
          </h2>
          <p style={{ margin: '6px 0 0', color: '#94a3b8', fontSize: '0.9rem' }}>
            Configure, preview, save, and export BOQ Summaries, Accomplishment Reports, Progress Billing Working Copies, and T0–T12 layouts directly from the immutable Master BOQ source.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <Link
            href={templatesHref}
            style={{
              background: 'linear-gradient(135deg, #2563eb, #3b82f6)',
              color: '#fff',
              padding: '10px 18px',
              borderRadius: '8px',
              fontWeight: 700,
              textDecoration: 'none',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              fontSize: '0.9rem',
            }}
          >
            <FileSpreadsheet size={18} /> Open Master BOQ Report Builder <ArrowRight size={16} />
          </Link>
          <Link
            href={verificationHref}
            style={{
              background: 'rgba(15, 23, 42, 0.85)',
              color: '#cbd5e1',
              border: '1px solid rgba(148,163,184,0.35)',
              padding: '10px 16px',
              borderRadius: '8px',
              fontWeight: 600,
              textDecoration: 'none',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              fontSize: '0.88rem',
            }}
          >
            <ShieldCheck size={17} /> BOQ Verification
          </Link>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '14px' }}>
        <div style={{ background: 'rgba(10,15,30,0.75)', border: '1px solid rgba(56,189,248,0.28)', borderRadius: '12px', padding: '16px' }}>
          <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>Master BOQ Source</div>
          <div style={{ color: '#f8fafc', fontSize: '1rem', fontWeight: 700, marginTop: '6px' }}>
            {boqSource ? boqSource.fileName : 'No Awarded BOQ uploaded yet'}
          </div>
          <div style={{ color: '#64748b', fontSize: '0.78rem', marginTop: '4px' }}>
            {boqSource ? `Uploaded ${new Date(boqSource.createdAt).toLocaleDateString()}` : 'Upload in Documents & Intake to unlock report exports.'}
          </div>
        </div>
        <div style={{ background: 'rgba(10,15,30,0.75)', border: '1px solid rgba(139,92,246,0.28)', borderRadius: '12px', padding: '16px' }}>
          <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>Saved Project Report Layouts</div>
          <div style={{ color: '#ddd6fe', fontSize: '1.5rem', fontWeight: 800, marginTop: '4px' }}>{savedLayouts.length}</div>
          <div style={{ color: '#64748b', fontSize: '0.78rem', marginTop: '2px' }}>Reusable versioned Master BOQ &amp; T0–T12 layouts</div>
        </div>
        <Link
          href="/reports"
          style={{
            background: 'rgba(10,15,30,0.75)',
            border: '1px solid rgba(16,185,129,0.28)',
            borderRadius: '12px',
            padding: '16px',
            textDecoration: 'none',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
          }}
        >
          <div>
            <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>Company &amp; Financial Reporting</div>
            <div style={{ color: '#6ee7b7', fontSize: '1rem', fontWeight: 700, marginTop: '6px' }}>
              Open System Reports &rarr;
            </div>
          </div>
          <div style={{ color: '#64748b', fontSize: '0.78rem', marginTop: '6px' }}>
            Project-scoped financial, procurement, and cost summaries
          </div>
        </Link>
      </div>

      <div style={{ background: 'rgba(10,15,30,0.7)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '12px', overflowX: 'auto' }}>
        {savedLayouts.length === 0 ? (
          <div style={{ padding: '24px', textAlign: 'center', color: '#94a3b8', fontSize: '0.9rem' }}>
            No custom saved report layouts yet. Use <Link href={templatesHref} style={{ color: '#38bdf8', fontWeight: 700 }}>Master BOQ Report Builder</Link> to customize columns, save reusable layouts, and export Excel/PDF reports.
          </div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.1)', color: '#94a3b8', textAlign: 'left' }}>
                <th style={{ padding: '12px 16px' }}>Layout Name</th>
                <th style={{ padding: '12px 16px' }}>Type</th>
                <th style={{ padding: '12px 16px' }}>Scope</th>
                <th style={{ padding: '12px 16px' }}>Version</th>
                <th style={{ padding: '12px 16px' }}>Updated</th>
                <th style={{ padding: '12px 16px', textAlign: 'right' }}>Open</th>
              </tr>
            </thead>
            <tbody>
              {savedLayouts.map((layout) => (
                <tr key={layout.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)', color: '#e2e8f0' }}>
                  <td style={{ padding: '12px 16px', fontWeight: 600 }}>{layout.templateName}</td>
                  <td style={{ padding: '12px 16px', color: '#94a3b8' }}>{layout.templateCode}</td>
                  <td style={{ padding: '12px 16px' }}>
                    <span style={{
                      padding: '3px 8px',
                      borderRadius: '999px',
                      fontSize: '0.74rem',
                      fontWeight: 600,
                      background: layout.sharingScope === 'PROJECT_SHARED' ? 'rgba(56,189,248,0.16)' : 'rgba(148,163,184,0.16)',
                      color: layout.sharingScope === 'PROJECT_SHARED' ? '#7dd3fc' : '#cbd5e1',
                    }}>
                      {layout.sharingScope === 'PROJECT_SHARED' ? 'Project Shared' : 'Private'}
                    </span>
                  </td>
                  <td style={{ padding: '12px 16px' }}>v{layout.versionNumber}</td>
                  <td style={{ padding: '12px 16px', color: '#94a3b8' }}>{new Date(layout.updatedAt).toLocaleDateString()}</td>
                  <td style={{ padding: '12px 16px', textAlign: 'right' }}>
                    <Link href={templatesHref} style={{ color: '#38bdf8', fontWeight: 600, textDecoration: 'none' }}>
                      Open Builder &rarr;
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
