'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ErpModuleShell,
  ErpKpiStrip,
  ErpFilterToolbar,
  ErpDataTable,
  ErpStatusBadge,
  formatPhp,
  type ErpColumn,
  type ErpTabItem,
} from '@/components/erp';

type EquipTab = 'OVERVIEW' | 'REGISTRY' | 'DEPLOYMENTS' | 'UTILIZATION' | 'MAINTENANCE' | 'FLEET_TRACKING';

export default function EquipmentCommandCenterClient({
  equipment,
  utilSummary,
  maintSummary,
  aiStats,
  scopeLabel,
}: {
  equipment: any[];
  utilSummary: any;
  maintSummary: any;
  aiStats: any;
  scopeLabel: string;
}) {
  const [activeTab, setActiveTab] = useState<EquipTab>('OVERVIEW');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const stats = useMemo(() => {
    const active = equipment.filter((e) => e.status === 'ACTIVE').length;
    const idle = equipment.filter((e) => e.status === 'IDLE' || e.status === 'STANDBY').length;
    const maintenance = equipment.filter((e) => e.status === 'MAINTENANCE').length;
    const connectedDevices = equipment.filter((e) => Boolean(e.fmsDeviceId)).length;
    return { active, idle, maintenance, connectedDevices };
  }, [equipment]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return equipment.filter((e) => {
      if (statusFilter !== 'ALL' && String(e.status || '').toUpperCase() !== statusFilter) return false;
      if (!q) return true;
      return (
        String(e.equipmentCode || e.code || '').toLowerCase().includes(q) ||
        String(e.name || '').toLowerCase().includes(q) ||
        String(e.type || e.category || '').toLowerCase().includes(q) ||
        String(e.ownershipType || '').toLowerCase().includes(q)
      );
    });
  }, [equipment, search, statusFilter]);

  const cols: ErpColumn<any>[] = [
    { key: 'code', label: 'Asset Code', sortable: true, sortValue: (e) => e.equipmentCode || e.code || '', render: (e) => <strong>{e.equipmentCode || e.code || '—'}</strong> },
    { key: 'name', label: 'Equipment Name', sortable: true, render: (e) => e.name || '—' },
    { key: 'category', label: 'Type / Category', sortable: true, render: (e) => e.category || e.type || '—' },
    { key: 'ownership', label: 'Ownership', render: (e) => e.ownershipType || 'OWNED' },
    { key: 'telemetry', label: 'Telemetry Device', render: (e) => (e.fmsDeviceId ? <ErpStatusBadge label="DEVICE LINKED" tone="info" size="xs" /> : <span style={{ color: '#64748b', fontSize: '0.76rem' }}>Manual Logs Only</span>) },
    { key: 'status', label: 'Status', sortable: true, render: (e) => <ErpStatusBadge label={e.status || 'ACTIVE'} size="xs" /> },
  ];

  const tabs: ErpTabItem[] = [
    { id: 'OVERVIEW', label: 'Overview' },
    { id: 'REGISTRY', label: 'Equipment Registry', badge: equipment.length },
    { id: 'DEPLOYMENTS', label: 'Deployments & Transfers' },
    { id: 'UTILIZATION', label: 'Utilization & Costs' },
    { id: 'MAINTENANCE', label: 'Maintenance & Repairs', badge: Number(maintSummary.scheduled || 0) + Number(maintSummary.overdue || 0) },
    { id: 'FLEET_TRACKING', label: 'Fleet Tracking & Diagnostics' },
  ];

  return (
    <ErpModuleShell
      title="Equipment & Fleet Command Center"
      subtitle="Master registry, deployments, utilization, maintenance costs, and telemetry status. Offline/unconnected devices are explicitly marked and never simulated as live."
      scopeLabel={scopeLabel}
      breadcrumbs={[{ label: 'Dashboard', href: '/' }, { label: 'Equipment & Fleet' }]}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={(id) => { setActiveTab(id as EquipTab); setSearch(''); setStatusFilter('ALL'); }}
      testId="equipment-command-center"
      actions={
        <>
          <Link href="/equipment/utilization" className="erp-btn erp-btn-secondary erp-btn-sm">Log Utilization</Link>
          <Link href="/equipment/registry" className="erp-btn erp-btn-primary erp-btn-sm">Manage Registry</Link>
        </>
      }
    >
      <ErpKpiStrip
        items={[
          { label: 'Total Equipment', value: equipment.length, sublabel: `${stats.active} active · ${stats.idle} idle`, accent: 'cyan' },
          { label: 'Under Maintenance', value: stats.maintenance, sublabel: `${maintSummary.scheduled || 0} scheduled · ${maintSummary.overdue || 0} overdue`, accent: stats.maintenance > 0 || maintSummary.overdue > 0 ? 'amber' : 'green' },
          { label: 'Operating Hours', value: Number(utilSummary.totalHours || 0).toFixed(1), sublabel: `${utilSummary.totalLogs || 0} log(s) recorded`, accent: 'purple' },
          { label: 'Fuel Consumed (L)', value: Number(utilSummary.totalFuel || 0).toFixed(1), accent: 'amber' },
          { label: 'Operating & Maint. Cost', value: formatPhp(Number(utilSummary.totalCost || 0) + Number(maintSummary.totalCost || 0)), sublabel: 'Reconciled w/ Project Cost Ledger', accent: 'blue' },
          { label: 'Connected Telemetry', value: `${stats.connectedDevices} / ${equipment.length}`, sublabel: stats.connectedDevices === 0 ? 'Manual mode (no paid GPS active)' : 'Devices linked (distinct from active)', accent: stats.connectedDevices > 0 ? 'cyan' : 'neutral' },
          { label: 'Diagnostic Alerts', value: Number(aiStats.openFindings || 0), sublabel: 'Genuine open findings', accent: Number(aiStats.openFindings || 0) > 0 ? 'red' : 'green' },
        ]}
      />

      {(activeTab === 'OVERVIEW' || activeTab === 'REGISTRY') && (
        <>
          <ErpFilterToolbar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search equipment code, name, or type…"
            filters={[
              {
                id: 'status',
                label: 'Status',
                value: statusFilter,
                onChange: setStatusFilter,
                options: [
                  { value: 'ALL', label: 'All Statuses' },
                  { value: 'ACTIVE', label: 'Active' },
                  { value: 'IDLE', label: 'Idle' },
                  { value: 'MAINTENANCE', label: 'Maintenance' },
                ],
              },
            ]}
            resultCount={`${filtered.length} asset(s)`}
            onReset={() => { setSearch(''); setStatusFilter('ALL'); }}
          />
          <ErpDataTable
            columns={cols}
            rows={filtered}
            emptyMessage="No equipment assets registered in the active scope."
            testId="equipment-master-register"
          />
        </>
      )}

      {activeTab === 'DEPLOYMENTS' && (
        <div className="erp-card">
          <h3 className="erp-section-title">Deployments &amp; Project Transfers</h3>
          <p className="erp-empty-inline">Assign machinery to projects and track historical transfer records.</p>
          <div className="erp-quick-actions">
            <Link href="/equipment/deployments" className="erp-btn erp-btn-primary erp-btn-sm">Open Deployments &amp; Transfers →</Link>
          </div>
        </div>
      )}

      {activeTab === 'UTILIZATION' && (
        <div className="erp-card">
          <h3 className="erp-section-title">Utilization Logs, Fuel &amp; Operating Costs</h3>
          <p className="erp-empty-inline">Record daily engine hours, fuel consumption, and operating costs synchronized with project cost ledgers.</p>
          <div className="erp-quick-actions">
            <Link href="/equipment/utilization" className="erp-btn erp-btn-primary erp-btn-sm">Open Utilization Logs →</Link>
            <Link href="/equipment/reports" className="erp-btn erp-btn-secondary erp-btn-sm">Equipment Reports →</Link>
          </div>
        </div>
      )}

      {activeTab === 'MAINTENANCE' && (
        <div className="erp-card">
          <h3 className="erp-section-title">Preventive Maintenance &amp; Repairs</h3>
          <p className="erp-empty-inline">Track scheduled, completed, and overdue maintenance events.</p>
          <div className="erp-quick-actions">
            <Link href="/equipment/maintenance" className="erp-btn erp-btn-primary erp-btn-sm">Open Maintenance Workspace →</Link>
          </div>
        </div>
      )}

      {activeTab === 'FLEET_TRACKING' && (
        <div className="erp-card">
          <h3 className="erp-section-title">Fleet Tracking, Telemetry &amp; Diagnostics</h3>
          <div className="erp-alert erp-alert-info" style={{ fontSize: '0.79rem' }}>
            <div>
              <strong>Telemetry Disclosure:</strong> External paid integrations (Geotab FMS / Hikvision live feeds) are <strong>not activated</strong> in this Training Preview. Active equipment count ({stats.active}) is strictly separated from connected telemetry devices ({stats.connectedDevices}). Simulated telemetry is never displayed as live GPS data.
            </div>
          </div>
          <div className="erp-quick-actions">
            <Link href="/equipment/fms-dashboard" className="erp-btn erp-btn-secondary erp-btn-sm">Geotab FMS Console</Link>
            <Link href="/equipment/hikvision" className="erp-btn erp-btn-secondary erp-btn-sm">Hikvision Devices</Link>
            <Link href="/equipment/fleet-map" className="erp-btn erp-btn-secondary erp-btn-sm">Fleet Map</Link>
            <Link href="/equipment/ai-center" className="erp-btn erp-btn-secondary erp-btn-sm">AI Diagnostics</Link>
          </div>
        </div>
      )}
    </ErpModuleShell>
  );
}
