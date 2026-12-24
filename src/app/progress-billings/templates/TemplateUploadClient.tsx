'use client';

import React, { useState } from 'react';
import { uploadDocumentTemplate } from '@/app/actions/documentTemplateActions';
import { toast } from 'sonner';
import { FiUploadCloud, FiFileText, FiCheckCircle } from 'react-icons/fi';
import { ErpStatusBadge } from '@/components/erp';

export default function TemplateUploadClient({ initialTemplates }: { initialTemplates: any[] }) {
  const [templates, setTemplates] = useState(initialTemplates);
  const [isUploading, setIsUploading] = useState(false);

  const handleUpload = async (templateType: string, templateName: string, file: File) => {
    setIsUploading(true);
    toast.info(`Uploading ${templateName}...`);

    try {
      const simulatedFileUrl = `https://storage.googleapis.com/pgh-pms-templates/${Date.now()}_${file.name}`;

      const formData = new FormData();
      formData.append('fileUrl', simulatedFileUrl);
      formData.append('fileName', file.name);
      formData.append('templateName', templateName);
      formData.append('templateType', templateType);

      const res = await uploadDocumentTemplate(formData);

      if (res.success) {
        toast.success(`${templateName} successfully uploaded.`);
        setTemplates((prev) => {
          const others = prev.filter((t) => t.templateType !== templateType);
          return [...others, res.data];
        });
      } else {
        toast.error(res.error || 'Failed to upload.');
      }
    } catch {
      toast.error('An error occurred during upload.');
    } finally {
      setIsUploading(false);
    }
  };

  const renderUploadCard = (title: string, type: string) => {
    const activeTemplate = templates.find((t) => t.templateType === type);

    return (
      <section className="erp-form-section" key={type}>
        <div className="erp-form-section-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '10px',
                background: 'rgba(56, 189, 248, 0.12)',
                border: '1px solid rgba(56, 189, 248, 0.3)',
                color: '#38bdf8',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <FiFileText size={20} />
            </div>
            <div>
              <h3 className="erp-form-section-title">{title}</h3>
              <p className="erp-form-section-subtitle">Supported formats: .docx, .xlsx</p>
            </div>
          </div>
          {activeTemplate ? (
            <ErpStatusBadge label="ACTIVE" tone="success" size="xs" />
          ) : (
            <ErpStatusBadge label="DEFAULT FALLBACK" tone="neutral" size="xs" />
          )}
        </div>

        {activeTemplate ? (
          <div
            style={{
              padding: '12px 14px',
              borderRadius: '8px',
              background: 'rgba(16, 185, 129, 0.08)',
              border: '1px solid rgba(16, 185, 129, 0.3)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '10px',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', color: '#e2e8f0', fontSize: '0.84rem', fontWeight: 600 }}>
              <FiCheckCircle color="#34d399" />
              {activeTemplate.fileName}
            </span>
            <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>
              {new Date(activeTemplate.updatedAt).toLocaleDateString()}
            </span>
          </div>
        ) : (
          <div className="erp-alert erp-alert-info">
            No custom template uploaded yet. The system will use the standard OneSystemsERP format.
          </div>
        )}

        <label
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
            padding: '28px 16px',
            borderRadius: '10px',
            border: '1px dashed rgba(148, 163, 184, 0.35)',
            background: '#090d16',
            cursor: isUploading ? 'not-allowed' : 'pointer',
            opacity: isUploading ? 0.65 : 1,
            textAlign: 'center',
          }}
        >
          <FiUploadCloud size={26} color="#38bdf8" />
          <div style={{ fontSize: '0.86rem', color: '#e2e8f0', fontWeight: 600 }}>
            Click to select a template file
          </div>
          <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Accepts .docx, .xlsx, .doc, .xls</div>
          <input
            type="file"
            style={{ display: 'none' }}
            accept=".docx,.xlsx,.doc,.xls"
            disabled={isUploading}
            onChange={(e) => {
              if (e.target.files && e.target.files[0]) {
                handleUpload(type, title, e.target.files[0]);
              }
            }}
          />
        </label>
      </section>
    );
  };

  return (
    <div className="erp-form-grid-2">
      {renderUploadCard('Progress Billing Template', 'PROGRESS_BILLING')}
      {renderUploadCard('Certificate of Payment Template', 'CERTIFICATE_OF_PAYMENT')}
    </div>
  );
}
