'use client';

import { usePathname } from 'next/navigation';

interface RouteTitleDef {
  prefix: string;
  title: string;
  subtitle?: string;
}

const ROUTE_TITLES: RouteTitleDef[] = [
  { prefix: '/executive/portfolio', title: 'Executive Center · Portfolio' },
  { prefix: '/executive/company', title: 'Executive Center · Company Overview' },
  { prefix: '/executive/validation', title: 'Executive Center · Validation' },
  { prefix: '/executive/reports', title: 'Executive Center · Reports' },
  { prefix: '/executive/ai-center', title: 'Executive Center · AI Command' },
  { prefix: '/executive', title: 'Executive Command Center' },
  { prefix: '/projects/awarded-boq', title: 'Projects · Awarded BOQ' },
  { prefix: '/projects/boq-consolidation', title: 'Projects · BOQ Consolidation' },
  { prefix: '/projects', title: 'Project Command Center' },
  { prefix: '/material-requests', title: 'Procurement · Material Requests' },
  { prefix: '/procurement/canvassing', title: 'Procurement · Canvassing' },
  { prefix: '/procurement/purchase-orders', title: 'Procurement · Purchase Orders' },
  { prefix: '/procurement/suppliers', title: 'Procurement · Suppliers' },
  { prefix: '/procurement', title: 'Procurement' },
  { prefix: '/deliveries', title: 'Deliveries & Receiving' },
  { prefix: '/inventory/stocks', title: 'Inventory · Stock Balances' },
  { prefix: '/inventory', title: 'Inventory Management' },
  { prefix: '/material-issuance', title: 'Material Issuance' },
  { prefix: '/collections', title: 'Finance · Collections' },
  { prefix: '/supplier-payables', title: 'Finance · Supplier & Subcontract Payables' },
  { prefix: '/expenses', title: 'Finance · Expenses' },
  { prefix: '/petty-cash', title: 'Finance · Petty Cash' },
  { prefix: '/finance/payment-batches', title: 'Finance · Payment Batches' },
  { prefix: '/finance/payroll-accounts', title: 'Finance · Payroll Accounts' },
  { prefix: '/finance/approved-payslips', title: 'Finance · Approved Payslips' },
  { prefix: '/finance', title: 'Finance Command Center' },
  { prefix: '/subcontracting', title: 'Subcontracting & Job Orders' },
  { prefix: '/job-orders', title: 'Subcontracting · Job Orders' },
  { prefix: '/progress-billings', title: 'Accomplishments · Progress Billings' },
  { prefix: '/accomplishments', title: 'Accomplishments' },
  { prefix: '/scheduling', title: 'Project Scheduling' },
  { prefix: '/payroll/company', title: 'Workforce & Payroll · Company Payroll' },
  { prefix: '/payroll/settings', title: 'Workforce & Payroll · Settings' },
  { prefix: '/payroll-payments', title: 'Workforce & Payroll · Payments' },
  { prefix: '/payroll', title: 'Workforce & Payroll' },
  { prefix: '/workers', title: 'Workforce & Payroll · Workers' },
  { prefix: '/hr', title: 'Workforce & HR' },
  { prefix: '/equipment', title: 'Equipment & Fleet' },
  { prefix: '/variation-orders/create', title: 'Variation Orders · Create' },
  { prefix: '/variation-orders', title: 'Variation Orders' },
  { prefix: '/reports', title: 'Analytics & Reports' },
  { prefix: '/documents', title: 'Document Management' },
  { prefix: '/knowledge-center', title: 'Knowledge Center' },
  { prefix: '/users', title: 'User & Access Management' },
  { prefix: '/admin/security', title: 'Security Operations Center' },
  { prefix: '/admin/user-roles', title: 'User & Access · Roles' },
  { prefix: '/admin/permissions', title: 'User & Access · Permissions' },
  { prefix: '/admin', title: 'Administration' },
  { prefix: '/settings', title: 'Settings' },
  { prefix: '/system-audit', title: 'System Audit' },
  { prefix: '/director-audit', title: 'Director Audit' },
  { prefix: '/ai-audit', title: 'AI Audit' },
  { prefix: '/boq-template', title: 'BOQ Templates' },
  { prefix: '/profile', title: 'My Profile' },
];

export default function PageTitle() {
  const pathname = usePathname() || '/';

  let title = 'Dashboard';
  if (pathname !== '/') {
    const match = ROUTE_TITLES.find((r) => pathname === r.prefix || pathname.startsWith(`${r.prefix}/`));
    if (match) {
      title = match.title;
    } else {
      const seg = pathname.split('/').filter(Boolean)[0] || 'Dashboard';
      title = seg.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    }
  }

  return (
    <span
      data-testid="topbar-module-title"
      style={{
        margin: 0,
        fontSize: '0.94rem',
        color: 'var(--text-primary)',
        fontWeight: 600,
        letterSpacing: '0.01em',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      }}
    >
      {title}
    </span>
  );
}
