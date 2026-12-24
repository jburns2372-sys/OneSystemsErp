import { prisma } from "@/lib/prisma";
import { notFound } from "next/navigation";
import AccomplishmentDataGrid from "@/components/AccomplishmentDataGrid";
import LinkedTransactionDocuments from "@/components/documents/LinkedTransactionDocuments";
import { ErpModuleShell } from "@/components/erp";

export default async function ViewAccomplishmentFilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const fileRecord = await prisma.projectAccomplishmentFile.findUnique({
    where: { id },
  });

  if (!fileRecord) return notFound();

  const safeFileRecord = JSON.parse(JSON.stringify(fileRecord));

  return (
    <ErpModuleShell
      title={fileRecord.fileName || "Accomplishment Workbook"}
      subtitle="Interactive BOQ accomplishment spreadsheet view with formula recalculation and linked vault evidence."
      breadcrumbs={[
        { label: "Dashboard", href: "/" },
        { label: "Accomplishments", href: "/accomplishments" },
        { label: fileRecord.fileName || "Workbook View" },
      ]}
      testId="accomplishment-file-view-page"
    >
      <div style={{ width: "100%", height: "calc(100vh - 12rem)", minHeight: "520px" }}>
        <AccomplishmentDataGrid fileRecord={safeFileRecord} />
      </div>
      <LinkedTransactionDocuments
        projectId={fileRecord.projectId}
        title="Linked Accomplishment Reports, Inspections & Site Photos"
        matchTerms={[fileRecord.fileName || "", "ACCOMPLISHMENT", "INSPECTION", "PROGRESS_PHOTO"]}
        moduleKeywords={["ACCOMPLISH"]}
        documentRoles={["PROGRESS_EVIDENCE"]}
      />
    </ErpModuleShell>
  );
}
