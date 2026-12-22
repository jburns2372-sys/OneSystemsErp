import { verifyOperationalSession } from '@/lib/dal/auth';
import { getUserPermissions } from '@/lib/permissions';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import { prisma } from '@/lib/prisma';
import Link from 'next/link';
import styles from '../../projects/page.module.css';

export const dynamic = 'force-dynamic';

export default async function StocksPage({ searchParams }: { searchParams: Promise<{ inStock?: string }> }) {
  const resolvedParams = await searchParams;
  const inStockOnly = resolvedParams?.inStock === 'true';

  const actor = await verifyOperationalSession();
  if (!actor) return <Link href="/login">Sign in to view inventory</Link>;
  const {userId,sessionVersion,role} = actor;
  const permissions = await getUserPermissions(userId);
  if (!permissions.IS_ADMIN && !permissions.INVENTORY?.canView) {
    return <p role="alert">Inventory access restricted.</p>;
  }
  const scope = await resolveAuthoritativeProjectScope();
  const load = async () => {
    const projectIds = scope.activeProjectId ? [scope.activeProjectId] : scope.authorizedProjectIds;
    if (!projectIds.length) return { rows: [], limited: false };
    const groups = await Promise.all(projectIds.map((projectId) =>
      withUboqRlsContext({projectId,userId,sessionVersion},async()=>{
        await assertProjectGraphOwnership(prisma,{userId,userRole:role,projectId});
        const [proj, resources, boqItems] = await Promise.all([
          prisma.project.findUnique({ where: { id: projectId }, select: { id: true, name: true, uboqGovernanceEnabled: true } }),
          prisma.uboqCanonicalResourceAccount.findMany({
            where: { projectId },
            select: {
              id: true,
              resourceCode: true,
              resourceClass: true,
              resourceDescription: true,
              resourceUomNormalized: true,
              activeApprovedQty: true,
              deliveredReceivedQty: true,
              consumedIssuedQty: true,
              availablePhysicalStockQty: true,
            },
            orderBy: { resourceCode: 'asc' },
          }),
          prisma.consolidatedBOQItem.findMany({
            where:{projectId},
            select:{id:true,itemCode:true,category:true,description:true,unit:true,quantity:true,
              deliveredQty:true,consumedQty:true,project:{select:{name:true}}},
            orderBy:{itemCode:'asc'}
          }),
        ]);
        if (proj?.uboqGovernanceEnabled && resources.length > 0) {
          return resources.map((r) => ({
            id: r.id,
            itemCode: r.resourceCode,
            category: String(r.resourceClass || 'MATERIAL'),
            description: r.resourceDescription,
            unit: r.resourceUomNormalized,
            quantity: Number(r.activeApprovedQty || 0),
            deliveredQty: Number(r.deliveredReceivedQty || 0),
            consumedQty: Number(r.consumedIssuedQty || 0),
            stockOnHandOverride: Number(r.availablePhysicalStockQty || 0),
            project: { name: proj.name },
          }));
        }
        return boqItems.map((b) => ({ ...b, stockOnHandOverride: null as number | null }));
      })
    ));
    return {rows:groups.flat(),limited:scope.discoveryStatus!=='OK'};
  };
  const result = await load().catch(()=>null);
  if (!result) return <section role="alert"><h1>Site Stocks &amp; Materials</h1>
    <p>Inventory could not be loaded. Check your selected project and access.</p>
    <Link href="/inventory">Back to Inventory Hub</Link></section>;
  const items = result.rows.map(item=>({
    ...item,
    stockOnHand: item.stockOnHandOverride !== null
      ? Number(item.stockOnHandOverride.toFixed(4))
      : Number((item.deliveredQty-item.consumedQty).toFixed(4))
  })).filter(item=>!inStockOnly || item.stockOnHand>0);

  return (
    <div className={styles.container} style={{ maxWidth: '1400px', margin: '0 auto' }}>
      <header className={styles.header}>
        <div>
          <Link href="/inventory" style={{ color: 'var(--text-secondary)', textDecoration: 'none', marginBottom: '10px', display: 'inline-block' }}>
            ← Back to Inventory Hub
          </Link>
          <h1>Site Stocks & Materials</h1>
          <p style={{ color: 'var(--text-secondary)', marginTop: '5px' }}>{items.length} of {result.rows.length} material lines · Approved deliveries less issued quantities</p>
          {result.limited && <p role="status">Limited project list. Select a project to see its inventory.</p>}
          
          <div style={{ marginTop: '20px' }}>
            <Link href={inStockOnly ? "/inventory/stocks" : "/inventory/stocks?inStock=true"}
              style={{display:'inline-block',padding:'8px 16px',borderRadius:'8px',background:'var(--accent-color)',color:'#000',fontWeight:'bold'}}>
              {inStockOnly ? 'Show all materials' : 'Show in-stock only'}
            </Link>
            {(permissions.IS_ADMIN || permissions.DELIVERY_RECEIVING?.canView) &&
              <Link href="/deliveries" style={{marginLeft:16}}>View delivery receipts →</Link>}
          </div>
        </div>
      </header>

      <div className={styles.tableContainer} style={{ overflowX: 'auto' }}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Project / Item</th><th>Category</th>
              <th>Item Description</th>
              <th>Unit</th>
              <th>Planned Qty</th>
              <th>Delivered Qty</th>
              <th>Consumed / Issued</th>
              <th>Stock on Hand</th>
            </tr>
          </thead>
          <tbody>
            {items.map(item => {
              const {stockOnHand} = item;
              const isLowStock = stockOnHand <= 0 && item.deliveredQty > 0;
              
              return (
                <tr key={item.id}>
                  <td>{item.project.name}<br/><strong>{item.itemCode}</strong></td>
                  <td>{item.category || '-'}</td>
                  <td>{item.description}</td>
                  <td>{item.unit}</td>
                  <td>{item.quantity}</td>
                  <td style={{ color: 'var(--accent-color)' }}>{item.deliveredQty}</td>
                  <td>{item.consumedQty}</td>
                  <td style={{ 
                    fontWeight: 'bold', 
                    color: isLowStock ? '#ef4444' : (stockOnHand > 0 ? '#10b981' : 'inherit')
                  }}>
                    {stockOnHand}
                  </td>
                </tr>
              );
            })}
            
            {items.length === 0 && (
              <tr>
                <td colSpan={8} style={{ textAlign: 'center', padding: '30px', color: 'var(--text-secondary)' }}>
                  {result.limited ? 'Select a project to verify inventory.' : inStockOnly ? 'No materials with a positive on-hand balance.' : 'No material lines for this selection.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
