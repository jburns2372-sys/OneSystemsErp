import {receivingScope} from '@/lib/receivingScope';
import styles from '../../projects/page.module.css';
import { prisma } from '@/lib/prisma';
import LogDeliveryForm from './LogDeliveryForm';

export const dynamic = 'force-dynamic';

export default async function NewDeliveryPage() {
  const scope=await receivingScope('delivery',undefined,true);
  if (!scope) return <p role="alert">Select an authorized project and check your access to continue.</p>;
  const {projectId}=scope;
  const rows=await scope.run(()=>prisma.purchaseOrder.findMany({
    where:{status:{in:['APPROVED','ISSUED','PARTIAL_DELIVERY']},mr:{projectId},
      OR:[{canvassFormId:null},{canvassForm:{projectId}}]},
    select:{id:true,poNumber:true,supplier:{select:{name:true}},mr:{select:{project:{select:{name:true}}}},
      items:{select:{id:true,quantity:true,deliveredApprovedQty:true,pendingDeliveryQty:true,resourceUnit:true,
        canonicalResource:{select:{resourceCode:true,resourceDescription:true,resourceUomNormalized:true,resourceClass:true}},
        consolidatedBoqItem:{select:{id:true,category:true,description:true,unit:true}}}}},
    orderBy:{createdAt:'desc'}
  })).catch(()=>null);
  if (!rows) return <p role="alert">Could not load purchase orders. Check project access and retry.</p>;
  const purchaseOrders=rows.map(po=>({...po,items:po.items.filter(i=>i.quantity-(i.deliveredApprovedQty??0)-(i.pendingDeliveryQty??0)>0.00001)})).filter(po=>po.items.length);
  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <div>
          <h1>Receive Delivery</h1>
          <p>Encode incoming deliveries for Project Accountant approval.</p>
        </div>
      </header>

      {purchaseOrders.length ? <LogDeliveryForm purchaseOrders={purchaseOrders} /> : <p role="status">No approved purchase orders with open quantities for this project.</p>}
    </div>
  );
}
