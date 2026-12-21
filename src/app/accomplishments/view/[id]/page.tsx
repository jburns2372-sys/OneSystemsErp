import { prisma } from "@/lib/prisma";
import { notFound } from "next/navigation";
import AccomplishmentDataGrid from "@/components/AccomplishmentDataGrid";
import LinkedTransactionDocuments from "@/components/documents/LinkedTransactionDocuments";

export default async function ViewAccomplishmentFilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const fileRecord = await prisma.projectAccomplishmentFile.findUnique({
    where: { id },
  });

  if (!fileRecord) return notFound();

  // Strip out any complex nested structures to pass to client component safely
  const safeFileRecord = JSON.parse(JSON.stringify(fileRecord));

  return (
    <div className="w-full p-4 space-y-6">
      <div className="w-full h-[calc(100vh-8rem)]">
        <AccomplishmentDataGrid fileRecord={safeFileRecord} />
      </div>
      <LinkedTransactionDocuments
        projectId={fileRecord.projectId}
        title="Linked Accomplishment Reports, Inspections & Site Photos"
        matchTerms={[fileRecord.fileName || '', 'ACCOMPLISHMENT', 'INSPECTION', 'PROGRESS_PHOTO']}
        moduleKeywords={['ACCOMPLISH']}
        documentRoles={['PROGRESS_EVIDENCE']}
      />
    </div>
  );
}
