'use client';

import React, { useState } from 'react';
import { createSubcontractor, updateSubcontractor } from '@/app/actions/subcontractingActions';
import { useRouter } from 'next/navigation';
import { ErpFormLayout, ErpFormSection, ErpFormField, ErpFormActions } from '@/components/erp';

export default function SubcontractorFormClient({ initialData, id }: { initialData?: any; id?: string }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [formData, setFormData] = useState({
    name: initialData?.name || '',
    businessName: initialData?.businessName || '',
    businessType: initialData?.businessType || 'CORPORATION',
    tradeCategory: initialData?.tradeCategory || 'General Works',
    address: initialData?.address || '',
    contactPerson: initialData?.contactPerson || '',
    contactNumber: initialData?.contactNumber || '',
    email: initialData?.email || '',
    tin: initialData?.tin || '',
    vatStatus: initialData?.vatStatus || 'VAT',
    pcabLicense: initialData?.pcabLicense || '',
    bankName: initialData?.bankName || '',
    bankAccountName: initialData?.bankAccountName || '',
    bankAccountNumber: initialData?.bankAccountNumber || '',
    gcashNumber: initialData?.gcashNumber || '',
  });

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    const res = id ? await updateSubcontractor(id, formData) : await createSubcontractor(formData);

    if (res.success) {
      router.push('/subcontracting/subcontractors');
    } else {
      setError(res.error || `Failed to ${id ? 'update' : 'register'} Subcontractor`);
    }
    setLoading(false);
  };

  return (
    <form onSubmit={handleSubmit} data-testid="subcontractor-form">
      <ErpFormLayout>
        {error && (
          <div className="erp-alert erp-alert-error" role="alert">
            <span>{error}</span>
          </div>
        )}

        <ErpFormSection
          title="Company Information"
          subtitle="Primary legal identity, business classification, and trade specialization."
        >
          <div className="erp-form-grid-2">
            <ErpFormField label="Company / Subcontractor Name" htmlFor="subcon-name" required>
              <input
                id="subcon-name"
                type="text"
                name="name"
                value={formData.name}
                onChange={handleChange}
                required
                placeholder="e.g. Summit MEPF Contractors Inc."
                className="erp-form-input"
              />
            </ErpFormField>

            <ErpFormField label="Registered Business Name" htmlFor="subcon-businessName">
              <input
                id="subcon-businessName"
                type="text"
                name="businessName"
                value={formData.businessName}
                onChange={handleChange}
                placeholder="SEC / DTI Registered Name"
                className="erp-form-input"
              />
            </ErpFormField>

            <ErpFormField label="Business Type" htmlFor="subcon-businessType">
              <select
                id="subcon-businessType"
                name="businessType"
                value={formData.businessType}
                onChange={handleChange}
                className="erp-form-select"
              >
                <option value="CORPORATION">Corporation</option>
                <option value="PARTNERSHIP">Partnership</option>
                <option value="SOLE_PROPRIATOR">Sole Proprietorship</option>
                <option value="INDIVIDUAL_CONTRACTOR">Individual / Freelance</option>
              </select>
            </ErpFormField>

            <ErpFormField label="Primary Trade Category" htmlFor="subcon-tradeCategory">
              <input
                id="subcon-tradeCategory"
                type="text"
                name="tradeCategory"
                value={formData.tradeCategory}
                onChange={handleChange}
                placeholder="e.g. Painting, Electrical, Concreting"
                className="erp-form-input"
              />
            </ErpFormField>

            <ErpFormField label="Business Address" htmlFor="subcon-address" spanFull>
              <textarea
                id="subcon-address"
                name="address"
                value={formData.address}
                onChange={handleChange}
                rows={2}
                placeholder="Street, city, province, postal code"
                className="erp-form-textarea"
              />
            </ErpFormField>
          </div>
        </ErpFormSection>

        <ErpFormSection
          title="Contact & Legal Information"
          subtitle="Authorized representative, tax registration, and PCAB accreditation details."
        >
          <div className="erp-form-grid-3">
            <ErpFormField label="Contact Person" htmlFor="subcon-contactPerson">
              <input
                id="subcon-contactPerson"
                type="text"
                name="contactPerson"
                value={formData.contactPerson}
                onChange={handleChange}
                className="erp-form-input"
              />
            </ErpFormField>

            <ErpFormField label="Contact Number" htmlFor="subcon-contactNumber">
              <input
                id="subcon-contactNumber"
                type="text"
                name="contactNumber"
                value={formData.contactNumber}
                onChange={handleChange}
                placeholder="+63 9XX XXX XXXX"
                className="erp-form-input"
              />
            </ErpFormField>

            <ErpFormField label="Email Address" htmlFor="subcon-email">
              <input
                id="subcon-email"
                type="email"
                name="email"
                value={formData.email}
                onChange={handleChange}
                placeholder="billing@subcontractor.ph"
                className="erp-form-input"
              />
            </ErpFormField>

            <ErpFormField label="TIN" htmlFor="subcon-tin">
              <input
                id="subcon-tin"
                type="text"
                name="tin"
                value={formData.tin}
                onChange={handleChange}
                placeholder="000-000-000-000"
                className="erp-form-input"
              />
            </ErpFormField>

            <ErpFormField label="VAT Status" htmlFor="subcon-vatStatus">
              <select
                id="subcon-vatStatus"
                name="vatStatus"
                value={formData.vatStatus}
                onChange={handleChange}
                className="erp-form-select"
              >
                <option value="VAT">VAT Registered</option>
                <option value="NON_VAT">Non-VAT</option>
              </select>
            </ErpFormField>

            <ErpFormField label="PCAB License" htmlFor="subcon-pcabLicense" help="If applicable">
              <input
                id="subcon-pcabLicense"
                type="text"
                name="pcabLicense"
                value={formData.pcabLicense}
                onChange={handleChange}
                className="erp-form-input"
              />
            </ErpFormField>
          </div>
        </ErpFormSection>

        <ErpFormSection
          title="Financial & Payment Details"
          subtitle="Bank transfer or digital wallet settlement accounts for progress billings."
        >
          <div className="erp-form-grid-2">
            <ErpFormField label="Bank Name" htmlFor="subcon-bankName">
              <input
                id="subcon-bankName"
                type="text"
                name="bankName"
                value={formData.bankName}
                onChange={handleChange}
                placeholder="e.g. BDO, BPI, Metrobank"
                className="erp-form-input"
              />
            </ErpFormField>

            <ErpFormField label="GCash Number" htmlFor="subcon-gcashNumber">
              <input
                id="subcon-gcashNumber"
                type="text"
                name="gcashNumber"
                value={formData.gcashNumber}
                onChange={handleChange}
                placeholder="09XX XXX XXXX"
                className="erp-form-input"
              />
            </ErpFormField>

            <ErpFormField label="Bank Account Name" htmlFor="subcon-bankAccountName">
              <input
                id="subcon-bankAccountName"
                type="text"
                name="bankAccountName"
                value={formData.bankAccountName}
                onChange={handleChange}
                className="erp-form-input"
              />
            </ErpFormField>

            <ErpFormField label="Bank Account Number" htmlFor="subcon-bankAccountNumber">
              <input
                id="subcon-bankAccountNumber"
                type="text"
                name="bankAccountNumber"
                value={formData.bankAccountNumber}
                onChange={handleChange}
                className="erp-form-input"
              />
            </ErpFormField>
          </div>

          <ErpFormActions>
            <button
              type="button"
              onClick={() => router.back()}
              className="erp-btn erp-btn-secondary"
              disabled={loading}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="erp-btn erp-btn-primary"
            >
              {loading ? 'Saving...' : id ? 'Update Subcontractor' : 'Register Subcontractor'}
            </button>
          </ErpFormActions>
        </ErpFormSection>
      </ErpFormLayout>
    </form>
  );
}
