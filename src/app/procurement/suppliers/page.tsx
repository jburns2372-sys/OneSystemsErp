import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { getUserPermissions } from '@/lib/permissions';
import styles from '../../projects/page.module.css';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import AccessRestrictedScreen from '@/components/navigation/AccessRestrictedScreen';

export const dynamic = 'force-dynamic';

export default async function SuppliersPage() {
  const actor = await verifyOperationalSession();
  if (!actor) redirect('/login');
  const permissions = await getUserPermissions(actor.userId);
  if (!permissions.IS_ADMIN && !permissions.PROCUREMENT?.canView) {
    return <AccessRestrictedScreen title="ACCESS RESTRICTED" message="Your current role does not have permission to view Vendors & Suppliers." />;
  }
  const canManageSuppliers = !permissions.IS_GUEST_USER && Boolean(permissions.IS_ADMIN || permissions.PROCUREMENT?.canCreate);
  const canEditSuppliers = !permissions.IS_GUEST_USER && Boolean(permissions.IS_ADMIN || permissions.PROCUREMENT?.canEditDraft || permissions.PROCUREMENT?.canCreate);

  const suppliers = await prisma.supplier.findMany({
    orderBy: { name: 'asc' }
  });

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <div>
          <h1>Vendors & Suppliers</h1>
          <p>Manage all vendor directory, contact information, and VAT settings.</p>
        </div>
        {canManageSuppliers && (
          <Link href="/procurement/suppliers/new" style={{ backgroundColor: 'var(--accent-color)', color: '#000', padding: '10px 20px', borderRadius: '8px', textDecoration: 'none', fontWeight: 'bold' }}>
            + Add Supplier
          </Link>
        )}
      </header>

      <div className={styles.tableContainer}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Supplier Name</th>
              <th>TIN</th>
              <th>Contact Person</th>
              <th>Terms of Payment</th>
              <th>VAT Type</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {suppliers.length === 0 ? (
              <tr>
                <td colSpan={6} className={styles.emptyState}>No suppliers found.</td>
              </tr>
            ) : suppliers.map(supplier => (
              <tr key={supplier.id}>
                <td>
                  <div className={styles.projectName}>{supplier.name}</div>
                  <div className={styles.projectLocation}>{supplier.address || 'No address provided'}</div>
                </td>
                <td>{supplier.tin || 'N/A'}</td>
                <td>
                  <div>{supplier.contactPerson || 'N/A'}</div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{supplier.contactNumber}</div>
                </td>
                <td>{supplier.paymentTerms || 'N/A'}</td>
                <td>
                  <span className={styles.badge} style={{ backgroundColor: supplier.isVatable ? '#16a34a' : '#4b5563', color: '#fff' }}>
                    {supplier.isVatable ? 'VAT' : 'NON-VAT'}
                  </span>
                </td>
                <td>
                  {canEditSuppliers ? (
                    <Link href={`/procurement/suppliers/${supplier.id}/edit`} style={{ color: 'var(--accent-color)', textDecoration: 'none', fontWeight: 'bold' }}>
                      Edit
                    </Link>
                  ) : (
                    <span style={{ color: 'var(--text-secondary)', fontSize: '0.82rem' }}>Read-only</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
