'use client';

import React, { useState } from 'react';

export default function UserTabs({
  profileContent,
  companyAccessContent,
  projectAccessContent,
}: {
  profileContent: React.ReactNode;
  companyAccessContent?: React.ReactNode;
  projectAccessContent: React.ReactNode;
}) {
  const [activeTab, setActiveTab] = useState<'profile' | 'companies' | 'projects'>('profile');

  return (
    <div>
      <nav aria-label="User Configuration Tabs" className="erp-tabs" style={{ marginBottom: '18px' }}>
        <button
          type="button"
          className={`erp-tab ${activeTab === 'profile' ? 'active' : ''}`}
          onClick={() => setActiveTab('profile')}
        >
          User Profile
        </button>
        {companyAccessContent && (
          <button
            type="button"
            className={`erp-tab ${activeTab === 'companies' ? 'active' : ''}`}
            data-testid="user-tab-company-access"
            onClick={() => setActiveTab('companies')}
          >
            Company Access
          </button>
        )}
        <button
          type="button"
          className={`erp-tab ${activeTab === 'projects' ? 'active' : ''}`}
          data-testid="user-tab-project-access"
          onClick={() => setActiveTab('projects')}
        >
          Project Access
        </button>
      </nav>

      <div>
        {activeTab === 'profile' && profileContent}
        {activeTab === 'companies' && companyAccessContent}
        {activeTab === 'projects' && projectAccessContent}
      </div>
    </div>
  );
}
