"use client";

import React, { useState, useEffect, useRef } from "react";
import dynamic from "next/dynamic";
import { FiX, FiMaximize, FiDownload, FiEdit2, FiSave, FiCopy, FiTarget, FiFileText } from "react-icons/fi";
import { toast } from "sonner";
import { createWorkingCopyAction, saveFileEditAction } from "@/app/actions/accomplishmentFileActions";
import { exportFortuneSheetToExcelJS } from "@/lib/excelExportService";
import { ErpStatusBadge } from "@/components/erp";

import "@fortune-sheet/react/dist/index.css";

const Workbook = dynamic(() => import("@fortune-sheet/react").then((mod) => mod.Workbook), {
  ssr: false,
  loading: () => (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "#0d121f",
        color: "#94a3b8",
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "12px" }}>
        <div
          className="erp-spin"
          style={{
            width: "28px",
            height: "28px",
            border: "3px solid rgba(0, 240, 255, 0.25)",
            borderTopColor: "var(--accent-color)",
            borderRadius: "50%",
          }}
        />
        <span style={{ fontSize: "0.86rem" }}>Loading Native Excel Engine...</span>
      </div>
    </div>
  ),
});

interface SpreadsheetViewerProps {
  fileRecord: any;
  onClose: () => void;
  readOnly?: boolean;
}

export default function SpreadsheetEditor({ fileRecord, onClose, readOnly = false }: SpreadsheetViewerProps) {
  const [data, setData] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);
  const [currentFilePath, setCurrentFilePath] = useState(fileRecord.originalFilePath);
  const [isSaving, setIsSaving] = useState(false);

  const workbookRef = useRef<any>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const loadExcelFile = async (filePath: string, mode: "READ_ONLY" | "EDIT") => {
    setIsLoading(true);
    try {
      const response = await fetch(filePath);
      if (!response.ok) throw new Error("Failed to download file");

      const blob = await response.blob();
      const file = new File([blob], fileRecord.fileName, {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });

      // @ts-ignore
      const LuckyExcel = (await import("luckyexcel")).default;

      LuckyExcel.transformExcelToLucky(file, (exportJson: any) => {
        if (!exportJson || !exportJson.sheets || exportJson.sheets.length === 0) {
          toast.error("Failed to parse Excel file.");
          setIsLoading(false);
          return;
        }

        const sheetData = exportJson.sheets.map((sheet: any) => {
          sheet.scrollLeft = 0;
          sheet.scrollTop = 0;
          if (sheet.frozen) delete sheet.frozen;
          if (sheet.luckysheet_select_save) delete sheet.luckysheet_select_save;

          if (sheet.config) {
            if (sheet.config.colhidden) delete sheet.config.colhidden;
            if (sheet.config.rowhidden) delete sheet.config.rowhidden;

            if (sheet.config.columnlen) {
              Object.keys(sheet.config.columnlen).forEach((key) => {
                if (sheet.config.columnlen[key] <= 5) {
                  delete sheet.config.columnlen[key];
                }
              });
            }

            if (sheet.config.rowlen) {
              Object.keys(sheet.config.rowlen).forEach((key) => {
                if (sheet.config.rowlen[key] <= 5) {
                  delete sheet.config.rowlen[key];
                }
              });
            }
          }

          if (sheet.images) delete sheet.images;
          if (sheet.calcChain) delete sheet.calcChain;

          return sheet;
        });

        setData(sheetData);
        setIsEditMode(mode === "EDIT");
        setCurrentFilePath(filePath);
        setIsLoading(false);
      });
    } catch (error) {
      console.error("Error loading file:", error);
      toast.error("Error parsing the file.");
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (fileRecord) {
      loadExcelFile(fileRecord.originalFilePath, "READ_ONLY");
    }
  }, [fileRecord]);

  const handleEditWorkingCopy = async () => {
    setIsLoading(true);
    try {
      const res = await createWorkingCopyAction(fileRecord.id as string);
      if (!res.success) {
        toast.error(res.error || "Failed to create working copy.");
        setIsLoading(false);
        return;
      }
      toast.success("Switched to Editable Working Copy.");
      await loadExcelFile(res.workingFilePath as string, "EDIT");
    } catch (error) {
      console.error(error);
      toast.error("An error occurred switching to edit mode.");
      setIsLoading(false);
    }
  };

  const handleSaveChanges = async () => {
    if (!isEditMode) return;
    setIsSaving(true);
    try {
      toast.info("Compiling Excel file...");
      const blob = await exportFortuneSheetToExcelJS(data);
      const buffer = await blob.arrayBuffer();
      const base64Data = Buffer.from(buffer).toString("base64");

      toast.info("Saving changes to server...");
      const res = await saveFileEditAction(fileRecord.id as string, base64Data);

      if (res.success) {
        toast.success("Changes saved successfully!");
      } else {
        toast.error(res.error || "Failed to save changes.");
      }
    } catch (error) {
      console.error("Error saving:", error);
      toast.error("Error saving the Excel file.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleDownload = async (type: "ORIGINAL" | "EDITED") => {
    try {
      const link = document.createElement("a");
      link.href = type === "ORIGINAL" ? fileRecord.originalFilePath : currentFilePath;
      link.download = type === "ORIGINAL" ? `Original_${fileRecord.fileName}` : `Edited_${fileRecord.fileName}`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch {
      toast.error("Failed to download file.");
    }
  };

  const handleGoToA1 = () => {
    setData((prev) =>
      prev.map((sheet) => ({
        ...sheet,
        scrollLeft: 0,
        scrollTop: 0,
      }))
    );
  };

  if (!mounted) return null;

  return (
    <div
      data-testid="spreadsheet-editor-overlay"
      style={{
        position: "fixed",
        inset: isFullscreen ? 0 : "12px",
        borderRadius: isFullscreen ? 0 : "12px",
        backgroundColor: "#0d121f",
        display: "flex",
        flexDirection: "column",
        boxShadow: "0 24px 64px rgba(0, 0, 0, 0.7)",
        border: "1px solid var(--glass-border)",
        overflow: "hidden",
        isolation: "isolate",
        zIndex: 2147483647,
      }}
    >
      {/* Viewer Header / Toolbar */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          backgroundColor: "#090d16",
          flexShrink: 0,
          zIndex: 10,
          borderBottom: "1px solid var(--glass-border)",
        }}
      >
        {/* Top Info Bar */}
        <div
          style={{
            minHeight: "48px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "6px 16px",
            borderBottom: "1px solid var(--glass-border)",
            gap: "12px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
            <FiFileText style={{ color: "var(--accent-color)", flexShrink: 0 }} size={18} />
            <h2
              style={{
                color: "var(--text-primary)",
                fontWeight: 700,
                fontSize: "0.9rem",
                margin: 0,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {fileRecord.fileName}
            </h2>
            {isEditMode && <ErpStatusBadge label="EDIT MODE" tone="warning" size="xs" />}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <button
              type="button"
              onClick={() => setIsFullscreen(!isFullscreen)}
              className="erp-btn erp-btn-ghost erp-btn-xs"
              title="Toggle Fullscreen"
            >
              <FiMaximize size={15} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="erp-btn erp-btn-danger erp-btn-xs"
              title="Close Viewer"
            >
              <FiX size={16} />
            </button>
          </div>
        </div>

        {/* Action Toolbar */}
        <div
          style={{
            minHeight: "48px",
            display: "flex",
            alignItems: "center",
            padding: "6px 16px",
            gap: "8px",
            overflowX: "auto",
          }}
        >
          {readOnly ? (
            <span style={{ color: "var(--text-secondary)", fontSize: "0.78rem", fontStyle: "italic" }}>
              Viewing Original File Format
            </span>
          ) : !isEditMode ? (
            <button type="button" onClick={handleEditWorkingCopy} className="erp-btn erp-btn-primary erp-btn-xs">
              <FiEdit2 size={13} />
              <span>Edit Working Copy</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => loadExcelFile(fileRecord.originalFilePath, "READ_ONLY")}
                className="erp-btn erp-btn-secondary erp-btn-xs"
              >
                <FiFileText size={13} />
                <span>View Original</span>
              </button>
              <button
                type="button"
                onClick={handleSaveChanges}
                disabled={isSaving}
                className="erp-btn erp-btn-primary erp-btn-xs"
              >
                <FiSave size={13} />
                <span>{isSaving ? "Saving..." : "Save Changes"}</span>
              </button>
              <button
                type="button"
                onClick={handleSaveChanges}
                disabled={isSaving}
                className="erp-btn erp-btn-secondary erp-btn-xs"
              >
                <FiCopy size={13} />
                <span>Save New Version</span>
              </button>
            </>
          )}

          <div style={{ width: "1px", height: "22px", backgroundColor: "var(--glass-border)", margin: "0 4px", flexShrink: 0 }} />

          <button type="button" onClick={() => handleDownload("ORIGINAL")} className="erp-btn erp-btn-secondary erp-btn-xs">
            <FiDownload size={13} />
            <span>Download Original</span>
          </button>
          {isEditMode && (
            <button type="button" onClick={() => handleDownload("EDITED")} className="erp-btn erp-btn-secondary erp-btn-xs">
              <FiDownload size={13} />
              <span>Download Edited (.xlsx)</span>
            </button>
          )}

          <div style={{ width: "1px", height: "22px", backgroundColor: "var(--glass-border)", margin: "0 4px", flexShrink: 0 }} />

          <button type="button" onClick={handleGoToA1} className="erp-btn erp-btn-ghost erp-btn-xs">
            <FiTarget size={13} />
            <span>Go to A1</span>
          </button>
        </div>
      </div>

      {/* Loading Overlay */}
      {isLoading && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            top: "96px",
            zIndex: 50,
            backgroundColor: "rgba(9, 13, 22, 0.86)",
            backdropFilter: "blur(4px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <div style={{ color: "var(--text-primary)", fontSize: "0.94rem", fontWeight: 700, display: "flex", flexDirection: "column", alignItems: "center", gap: "12px" }}>
            <div
              className="erp-spin"
              style={{
                width: "34px",
                height: "34px",
                border: "3px solid rgba(0, 240, 255, 0.25)",
                borderTopColor: "var(--accent-color)",
                borderRadius: "50%",
              }}
            />
            <span>Loading Spreadsheet Environment...</span>
          </div>
        </div>
      )}

      {/* FortuneSheet Workbook Container (preserved light spreadsheet canvas for Excel fidelity) */}
      <div style={{ flex: 1, position: "relative", backgroundColor: "#f8fafc", width: "100%", height: "100%", overflow: "hidden" }}>
        {data.length > 0 && (
          <div style={{ position: "absolute", inset: 0 }}>
            <Workbook
              ref={workbookRef}
              data={data}
              onChange={(d) => setData(d as any)}
              allowEdit={isEditMode}
              showToolbar={true}
              showSheetTabs={true}
              showFormulaBar={true}
            />
          </div>
        )}
      </div>
    </div>
  );
}
