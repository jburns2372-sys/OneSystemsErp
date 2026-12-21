import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { UnionBankApiService } from '@/services/unionBankApiService';
import { PaymentReconciliationService } from '@/services/paymentReconciliationService';

export const maxDuration = 60; // Next.js edge/serverless execution timeout

function isAuthorizedCronRequest(req: Request): boolean {
  const expectedSecret = process.env.CRON_SECRET?.trim();
  if (!expectedSecret) return false;
  const authHeader = req.headers.get('authorization') || '';
  const expectedHeader = `Bearer ${expectedSecret}`;
  const a = Buffer.from(authHeader, 'utf8');
  const b = Buffer.from(expectedHeader, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function GET(req: Request) {
  try {
    // Fail-closed cron secret validation (zero demo bypass in any runtime)
    if (!isAuthorizedCronRequest(req)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Find all payment lines that are currently Processing or Awaiting Settlement
    const pendingLines = await prisma.paymentBatchRow.findMany({
      where: {
        status: { in: ['PROCESSING', 'AWAITING_SETTLEMENT'] },
        senderReferenceId: { not: null }
      },
      take: 50 // Limit batch size for cron
    });

    let successCount = 0;
    let failureCount = 0;

    for (const line of pendingLines) {
      try {
        // Ping UnionBank API Status
        const status = await UnionBankApiService.checkTransactionStatus(line.id);

        if (status === 'SUCCESSFUL') {
          await PaymentReconciliationService.processSuccess(line.id, line.unionBankTransactionReference || 'POLL-UNKNOWN', new Date());
          successCount++;
        } else if (status === 'FAILED' || status === 'REJECTED' || status === 'RETURNED') {
          await PaymentReconciliationService.processFailure(line.id, 'POLL_ERR', 'Bank returned failure via polling');
          failureCount++;
        }
      } catch (err) {
        console.error(`Failed to poll status for line ${line.id}:`, err);
      }
    }

    return NextResponse.json({
      message: 'Polling complete',
      processed: pendingLines.length,
      successCount,
      failureCount
    }, { status: 200 });

  } catch (error) {
    console.error('Cron polling error:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
