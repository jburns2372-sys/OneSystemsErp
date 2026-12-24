'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { updateSupplier } from '@/app/actions/supplierActions';
import { ErpModuleShell, ErpFormSection, ErpFormField, ErpFormActions } from '@/components/erp';

export default function EditSupplierClient({ supplier }: { supplier: any }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      await updateSupplier(supplier.id, formData);
      router.push('/procurement/suppliers');
    });
  };

  return (
    <ErpModuleShell
      title={`Edit Supplier: ${supplier.name}`}
      subtitle="Update supplier commercial details, payment terms, and VAT registration."
      breadcrumbs={[
        { label: 'Dashboard', href: '/' },
        { label: 'Procurement', href: '/procurement' },
        { label: 'Suppliers', href: '/procurement/suppliers' },
        { label: supplier.name },
      ]}
    >
      <div className="erp-form-layout-1col">
        <form onSubmit={handleSubmit}>
          <ErpFormSection title="Supplier Information">
            <div className="erp-form-grid-2">
              <ErpFormField label="Supplier Name" htmlFor="edit-sup-name" required>
                <input id="edit-sup-name" name="name" defaultValue={supplier.name} required className="erp-form-input" />
              </ErpFormField>
              <ErpFormField label="TIN" htmlFor="edit-sup-tin">
                <input id="edit-sup-tin" name="tin" defaultValue={supplier.tin || ''} className="erp-form-input" />
              </ErpFormField>
              <ErpFormField label="Address" htmlFor="edit-sup-addr" spanFull>
                <input id="edit-sup-addr" name="address" defaultValue={supplier.address || ''} className="erp-form-input" />
              </ErpFormField>
              <ErpFormField label="Contact Person" htmlFor="edit-sup-contact">
                <input id="edit-sup-contact" name="contactPerson" defaultValue={supplier.contactPerson || ''} className="erp-form-input" />
              </ErpFormField>
              <ErpFormField label="Contact Number" htmlFor="edit-sup-phone">
                <input id="edit-sup-phone" name="contactNumber" defaultValue={supplier.contactNumber || ''} className="erp-form-input" />
              </ErpFormField>
              <ErpFormField label="Email" htmlFor="edit-sup-email">
                <input id="edit-sup-email" name="email" type="email" defaultValue={supplier.email || ''} className="erp-form-input" />
              </ErpFormField>
              <ErpFormField label="Terms of Payment" htmlFor="edit-sup-terms">
                <select id="edit-sup-terms" name="paymentTerms" defaultValue={supplier.paymentTerms || ''} className="erp-form-select">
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
              <ErpFormField label="VAT Setting" htmlFor="edit-sup-vat" required spanFull>
                <select id="edit-sup-vat" name="isVatable" defaultValue={supplier.isVatable ? 'true' : 'false'} required className="erp-form-select">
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
                {isPending ? 'Updating...' : 'Update Supplier'}
              </button>
            </ErpFormActions>
          </ErpFormSection>
        </form>
      </div>
    </ErpModuleShell>
  );
}
