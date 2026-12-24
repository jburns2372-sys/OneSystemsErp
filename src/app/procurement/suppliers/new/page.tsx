'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { createSupplier } from '@/app/actions/supplierActions';
import { ErpModuleShell, ErpFormSection, ErpFormField, ErpFormActions } from '@/components/erp';

export default function NewSupplierPage() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      await createSupplier(formData);
      router.push('/procurement/suppliers');
    });
  };

  return (
    <ErpModuleShell
      title="Add New Supplier"
      subtitle="Register an accredited materials or services vendor for canvassing and purchase orders."
      breadcrumbs={[
        { label: 'Dashboard', href: '/' },
        { label: 'Procurement', href: '/procurement' },
        { label: 'Suppliers', href: '/procurement/suppliers' },
        { label: 'Add Supplier' },
      ]}
    >
      <div className="erp-form-layout-1col">
        <form onSubmit={handleSubmit}>
          <ErpFormSection title="Supplier Information" subtitle="Provide commercial contact, TIN, payment terms, and VAT classification.">
            <div className="erp-form-grid-2">
              <ErpFormField label="Supplier Name" htmlFor="sup-name" required>
                <input id="sup-name" name="name" required className="erp-form-input" placeholder="Registered supplier name" />
              </ErpFormField>
              <ErpFormField label="TIN" htmlFor="sup-tin">
                <input id="sup-tin" name="tin" className="erp-form-input" placeholder="000-000-000-000" />
              </ErpFormField>
              <ErpFormField label="Address" htmlFor="sup-addr" spanFull>
                <input id="sup-addr" name="address" className="erp-form-input" placeholder="Complete business address" />
              </ErpFormField>
              <ErpFormField label="Contact Person" htmlFor="sup-contact">
                <input id="sup-contact" name="contactPerson" className="erp-form-input" placeholder="Primary account contact" />
              </ErpFormField>
              <ErpFormField label="Contact Number" htmlFor="sup-phone">
                <input id="sup-phone" name="contactNumber" className="erp-form-input" placeholder="+63 ..." />
              </ErpFormField>
              <ErpFormField label="Email" htmlFor="sup-email">
                <input id="sup-email" name="email" type="email" className="erp-form-input" placeholder="sales@supplier.com" />
              </ErpFormField>
              <ErpFormField label="Terms of Payment" htmlFor="sup-terms">
                <select id="sup-terms" name="paymentTerms" className="erp-form-select">
                  <option value="">-- Select Terms --</option>
                  <option value="CASH ON DELIVERY">CASH ON DELIVERY</option>
                  <option value="DATED CHECK ON DELIVERY">DATED CHECK ON DELIVERY</option>
                  <option value="PDC 30">PDC 30</option>
                  <option value="PDC 45">PDC 45</option>
                  <option value="PDC 60">PDC 60</option>
                  <option value="PDC 90">PDC 90</option>
                  <option value="PDC 180">PDC 180</option>
                  <option value="BANK TRANSFER">BANK TRANSFER</option>
                  <option value="GCASH">GCASH</option>
                </select>
              </ErpFormField>
              <ErpFormField label="VAT Setting" htmlFor="sup-vat" required spanFull>
                <select id="sup-vat" name="isVatable" required className="erp-form-select">
                  <option value="true">VAT Registered</option>
                  <option value="false">NON-VAT</option>
                </select>
              </ErpFormField>
            </div>
            <ErpFormActions align="between">
              <Link href="/procurement/suppliers" className="erp-btn erp-btn-secondary">
                Cancel
              </Link>
              <button type="submit" disabled={isPending} className="erp-btn erp-btn-primary">
                {isPending ? 'Saving...' : 'Save Supplier'}
              </button>
            </ErpFormActions>
          </ErpFormSection>
        </form>
      </div>
    </ErpModuleShell>
  );
}
