"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import * as XLSX from "xlsx";
import { FiX, FiSave, FiFileText, FiLock } from "react-icons/fi";
import { toast } from "sonner";
import { saveFileEditAction, saveAsNewAccomplishmentFileAction } from "@/app/actions/accomplishmentFileActions";

interface AccomplishmentDataGridProps {
  fileRecord: any;
  onClose?: () => void;
}

const WIDTH_MAP: Record<number, string> = {
  0: "2%",    // Item No
  1: "40%",   // Description
  2: "2%",    // Unit/s
  3: "3%",    // Qty
  4: "5%",    // Unit Cost
  5: "5%",    // Total Cost
  6: "4%",    // Weighted %
  7: "4%",    // Qty This Period
  8: "2%",    // Unit/s
  9: "5%",    // Total This Period
  10: "6%",   // PREVIOUS
  11: "6%",   // THIS PERIOD
  12: "7%",   // ACCOMPLISHMENT TO DATE
  13: "4%",   // %
  14: "5%",   // Remarks
};

export default function AccomplishmentDataGrid({ fileRecord, onClose }: AccomplishmentDataGridProps) {
  const [data, setData] = useState<any[][]>([]);
  const router = useRouter();
  const [isLoading, setIsLoading] = useState(true);
  const [workbook, setWorkbook] = useState<any>(null);
  const [mounted, setMounted] = useState(false);
  const [editingCell, setEditingCell] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState<string>("");
  const [selectedCell, setSelectedCell] = useState<{ r: number; c: number } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [tableStartRow, setTableStartRow] = useState(0);

  const tryEditCell = (r: number, c: number, initialChar?: string) => {
    if (fileRecord?.isLockedOriginal) return false;
    const row = data[r];
    if (!row) return false;
    const unitCost = parseFloat(String(row[4])) || 0;
    if (unitCost <= 0) return false;

    const remarks = String(row[14] || "").toLowerCase().trim();
    if (remarks === "completed") return false;

    const qtyVal = parseFloat(String(row[7])) || 0;
    const unitVal = String(row[8]).toLowerCase().trim();
    const originalQty = parseFloat(String(row[3])) || 0;
    const originalUnit = String(row[2]).toLowerCase().trim();

    const isOneLot = (qtyVal === 1 && unitVal === "lot") || (originalQty === 1 && originalUnit === "lot");

    if (isOneLot && c === 9) {
      setEditingCell(`${r}-${c}`);
      const thisPeriodAmt = parseFloat(String(row[11])) || 0;
      const thisPeriodPct = unitCost > 0 ? (thisPeriodAmt / unitCost) * 100 : 0;
      setEditingValue(initialChar !== undefined ? initialChar : thisPeriodAmt > 0 ? thisPeriodPct.toString() : "");
      return true;
    } else if (!isOneLot && c === 7) {
      setEditingCell(`${r}-${c}`);
      setEditingValue(initialChar !== undefined ? initialChar : String(row[7] ?? ""));
      return true;
    }
    return false;
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (editingCell) return;
      if (!selectedCell) return;

      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedCell((prev) => (prev ? { r: Math.max(2, prev.r - 1), c: prev.c } : null));
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedCell((prev) => (prev ? { r: Math.min(data.length - 1, prev.r + 1), c: prev.c } : null));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setSelectedCell((prev) => (prev ? { r: prev.r, c: Math.max(0, prev.c - 1) } : null));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        const maxC = data[selectedCell.r]?.length ? data[selectedCell.r].length - 1 : 15;
        setSelectedCell((prev) => (prev ? { r: prev.r, c: Math.min(maxC, prev.c + 1) } : null));
      } else if (e.key === "Enter") {
        e.preventDefault();
        tryEditCell(selectedCell.r, selectedCell.c);
      } else if (e.key.length === 1 && /[0-9.]/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (tryEditCell(selectedCell.r, selectedCell.c, e.key)) {
          e.preventDefault();
        }
      } else if (e.key === "Backspace" || e.key === "Delete") {
        if (tryEditCell(selectedCell.r, selectedCell.c, "")) {
          e.preventDefault();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedCell, editingCell, data, fileRecord]);

  useEffect(() => {
    setMounted(true);
    async function loadData() {
      try {
        setIsLoading(true);
        const targetPath = fileRecord.workingFilePath || fileRecord.originalFilePath;
        const response = await fetch(targetPath);
        if (!response.ok) throw new Error("Failed to fetch file");
        const arrayBuffer = await response.arrayBuffer();

        const parsedWorkbook = XLSX.read(arrayBuffer, { type: "array" });
        setWorkbook(parsedWorkbook);
        const firstSheetName = parsedWorkbook.SheetNames[0];
        const worksheet = parsedWorkbook.Sheets[firstSheetName];

        const jsonData = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: "" }) as any[][];

        let startRowIndex = 0;
        for (let i = 0; i < jsonData.length; i++) {
          const row = jsonData[i];
          if (
            row.some((cell) => {
              const str = String(cell).toLowerCase();
              return str.includes("item") || str.includes("description");
            })
          ) {
            startRowIndex = i;
            break;
          }
        }
        setTableStartRow(startRowIndex);

        let cleanedData = jsonData.slice(startRowIndex);

        let foundTotalProjectCost = false;
        cleanedData = cleanedData.filter((row) => {
          const rStr = row.join(" ").toUpperCase();
          if (rStr.includes("TOTAL PROJECT COST")) {
            if (foundTotalProjectCost) return false;
            foundTotalProjectCost = true;
          }
          return true;
        });

        const endRowIndex = cleanedData.findIndex((row) =>
          row.some((cell) => {
            if (typeof cell !== "string") return false;
            const str = cell.toLowerCase().trim();
            return str.includes("prepared by") || str.includes("reviewed by") || str.includes("noted by");
          })
        );

        if (endRowIndex !== -1) {
          cleanedData = cleanedData.slice(0, endRowIndex);
        }

        let maxCols = 0;
        const headerRowsToCheck = cleanedData.slice(0, 2);
        headerRowsToCheck.forEach((row) => {
          let cols = row.length;
          while (cols > 0 && (row[cols - 1] === null || row[cols - 1] === undefined || String(row[cols - 1]).trim() === "")) {
            cols--;
          }
          if (cols > maxCols) maxCols = cols;
        });

        if (maxCols > 0) {
          cleanedData = cleanedData.map((row) => row.slice(0, maxCols));
        }

        let totalProjCost = 0;
        for (let r = cleanedData.length - 1; r >= 0; r--) {
          const rStr = cleanedData[r].join(" ").toUpperCase();
          if (rStr.includes("TOTAL PROJECT COST")) {
            totalProjCost = parseFloat(String(cleanedData[r][5])) || 0;
            break;
          }
        }

        cleanedData = cleanedData.map((row, i) => {
          if (i < 2) return row;

          const totalItemCost = parseFloat(String(row[5])) || 0;
          if (totalItemCost > 0) {
            const totalToDate = parseFloat(String(row[9])) || 0;
            const prev = parseFloat(String(row[10])) || 0;

            row[11] = totalToDate - prev;
            row[12] = totalToDate;

            if (totalProjCost > 0) {
              row[6] = (totalItemCost / totalProjCost) * 100;
              row[13] = (row[12] / totalProjCost) * 100;
            } else {
              row[6] = 0;
              row[13] = 0;
            }

            row[14] = row[12] >= totalItemCost - 0.01 ? "Completed" : "Ongoing";
          } else {
            row[11] = "";
            row[12] = "";
            row[13] = "";
          }
          return row;
        });

        setData(cleanedData);
      } catch (error) {
        console.error("Error loading Excel:", error);
        toast.error("Failed to parse the Excel data.");
      } finally {
        setIsLoading(false);
      }
    }

    if (fileRecord) {
      loadData();
    }
  }, [fileRecord]);

  const commitPercentageEdit = (rowIndex: number, val: string, unitCost: number, currentData?: any[][]) => {
    const parsedVal = parseFloat(val) || 0;
    const baseData = currentData || data;
    const newData = [...baseData];
    const newRow = [...newData[rowIndex]];

    const prevAmount = parseFloat(String(newRow[10])) || 0;
    const prevPercentage = unitCost > 0 ? (prevAmount / unitCost) * 100 : 0;
    const totalPercentage = prevPercentage + parsedVal;

    if (totalPercentage > 100) {
      window.alert("percentage input exceeds 100%");
      return;
    }

    const totalAmount = unitCost * (totalPercentage / 100);
    newRow[9] = totalAmount;
    newRow[11] = totalAmount - prevAmount;
    newRow[12] = totalAmount;

    let totalProjCost = 0;
    for (let r = newData.length - 1; r >= 0; r--) {
      const rStr = newData[r].join(" ").toUpperCase();
      if (rStr.includes("TOTAL PROJECT COST")) {
        totalProjCost = parseFloat(String(newData[r][5])) || 0;
        break;
      }
    }
    newRow[13] = totalProjCost > 0 ? (newRow[12] / totalProjCost) * 100 : 0;

    const totalItemCost = parseFloat(String(newRow[5])) || 0;
    newRow[14] = newRow[12] >= totalItemCost - 0.01 ? "Completed" : "Ongoing";

    newData[rowIndex] = newRow;
    setData(newData);
    return newData;
  };

  const commitQuantityEdit = (
    rowIndex: number,
    val: string,
    unitCost: number,
    originalQty: number,
    currentData?: any[][]
  ) => {
    const parsedVal = parseFloat(val) || 0;
    const baseData = currentData || data;
    const newData = [...baseData];
    const newRow = [...newData[rowIndex]];

    const prevAmount = parseFloat(String(newRow[10])) || 0;
    const prevQty = unitCost > 0 ? prevAmount / unitCost : 0;
    const totalQtyNew = prevQty + parsedVal;

    if (totalQtyNew > originalQty) {
      window.alert("qty input exceeds awarded boq");
      return;
    }

    newRow[7] = val === "" ? prevQty : totalQtyNew;

    const totalAmount = unitCost * newRow[7];
    newRow[9] = totalAmount;
    newRow[11] = totalAmount - prevAmount;
    newRow[12] = totalAmount;

    let totalProjCost = 0;
    for (let r = newData.length - 1; r >= 0; r--) {
      const rStr = newData[r].join(" ").toUpperCase();
      if (rStr.includes("TOTAL PROJECT COST")) {
        totalProjCost = parseFloat(String(newData[r][5])) || 0;
        break;
      }
    }
    newRow[13] = totalProjCost > 0 ? (newRow[12] / totalProjCost) * 100 : 0;

    const totalItemCost = parseFloat(String(newRow[5])) || 0;
    newRow[14] = newRow[12] >= totalItemCost - 0.01 ? "Completed" : "Ongoing";

    newData[rowIndex] = newRow;
    setData(newData);
    return newData;
  };

  const handleSave = async (isLocking: boolean = false) => {
    try {
      setIsSaving(true);

      let dataToSave = data;
      if (editingCell) {
        const [rStr, cStr] = editingCell.split("-");
        const r = parseInt(rStr, 10);
        const c = parseInt(cStr, 10);
        const row = data[r];
        const unitCost = parseFloat(String(row[4])) || 0;
        const originalQty = parseFloat(String(row[3])) || 0;

        if (c === 9) {
          const updated = commitPercentageEdit(r, editingValue, unitCost, data);
          if (updated) dataToSave = updated;
        } else if (c === 7) {
          const updated = commitQuantityEdit(r, editingValue, unitCost, originalQty, data);
          if (updated) dataToSave = updated;
        }
        setEditingCell(null);
      }

      let finalFileName = fileRecord.fileName;
      let isOverwrite = false;

      if (!isLocking) {
        if (window.confirm("Click 'OK' to overwrite the current file.\nClick 'Cancel' to save as a new file.")) {
          isOverwrite = true;
        } else {
          const defaultName = fileRecord.fileName.replace(".xlsx", "_updated.xlsx");
          const newName = window.prompt("Save As: Enter a new file name", defaultName);
          if (!newName) {
            setIsSaving(false);
            return;
          }
          finalFileName = newName;
          if (!finalFileName.toLowerCase().endsWith(".xlsx")) finalFileName += ".xlsx";
        }
      } else {
        if (
          !confirm(
            "Are you sure you want to LOCK this document? It will be marked as final and can no longer be edited."
          )
        ) {
          setIsSaving(false);
          return;
        }
        isOverwrite = true;
      }

      toast.loading(isLocking ? "Locking document..." : "Saving...", { id: "save-file" });

      if (isLocking) {
        dataToSave = dataToSave.map((row, i) => {
          if (i < 2) return row;
          const newRow = [...row];
          const qtyVal = parseFloat(String(row[7])) || 0;
          const unitVal = String(row[8]).toLowerCase().trim();
          const originalQty = parseFloat(String(row[3])) || 0;
          const originalUnit = String(row[2]).toLowerCase().trim();
          const unitCost = parseFloat(String(row[4])) || 0;

          const isOneLot = (qtyVal === 1 && unitVal === "lot") || (originalQty === 1 && originalUnit === "lot");

          if (isOneLot && unitCost > 0) {
            const currentInput = row[9] !== null && row[9] !== undefined ? String(row[9]) : "";
            if (currentInput === "") {
              const prev = parseFloat(String(newRow[10])) || 0;
              newRow[9] = prev;
              newRow[11] = 0;
              newRow[12] = prev;

              let totalProjCost = 0;
              for (let r = dataToSave.length - 1; r >= 0; r--) {
                const rStr = dataToSave[r].join(" ").toUpperCase();
                if (rStr.includes("TOTAL PROJECT COST")) {
                  totalProjCost = parseFloat(String(dataToSave[r][5])) || 0;
                  break;
                }
              }
              if (totalProjCost > 0) newRow[13] = (newRow[12] / totalProjCost) * 100;

              const tItemCost = parseFloat(String(newRow[5])) || 0;
              newRow[14] = newRow[12] >= tItemCost - 0.01 ? "Completed" : "Ongoing";
            }
          }
          return newRow;
        });
        setData(dataToSave);
      }

      if (!workbook) {
        toast.error("Original workbook data missing. Cannot save safely.", { id: "save-file" });
        setIsSaving(false);
        return;
      }

      const wsName = workbook.SheetNames[0];
      const ws = workbook.Sheets[wsName];

      const excelDataToSave = dataToSave.map((row, i) => {
        if (i < 2) return row;
        const newRow = [...row];
        if (typeof newRow[6] === "number") newRow[6] = newRow[6] / 100;

        const rIndex = tableStartRow + i;
        const c11 = ws[XLSX.utils.encode_cell({ r: rIndex, c: 11 })];
        const c12 = ws[XLSX.utils.encode_cell({ r: rIndex, c: 12 })];
        const c13 = ws[XLSX.utils.encode_cell({ r: rIndex, c: 13 })];

        if (c11 && c11.f) newRow[11] = undefined;
        if (c12 && c12.f) newRow[12] = undefined;
        if (c13 && c13.f) {
          newRow[13] = undefined;
        } else if (typeof newRow[13] === "number") {
          newRow[13] = newRow[13] / 100;
        }

        return newRow;
      });

      XLSX.utils.sheet_add_aoa(ws, excelDataToSave, { origin: { r: tableStartRow, c: 0 } });
      const base64Data = XLSX.write(workbook, { type: "base64", bookType: "xlsx" });

      const result = isOverwrite
        ? await saveFileEditAction(fileRecord.id, base64Data, isLocking)
        : await saveAsNewAccomplishmentFileAction(
            fileRecord.projectId,
            base64Data,
            finalFileName,
            fileRecord.fileType,
            isLocking
          );

      if (result.success) {
        toast.success(isLocking ? "Document permanently locked!" : "File saved successfully!", { id: "save-file" });
        if (isLocking || !isOverwrite) {
          if (onClose) {
            onClose();
          } else {
            router.push("/progress-billings");
            router.refresh();
          }
        }
      } else {
        toast.error("Failed to save: " + result.error, { id: "save-file" });
      }
    } catch (e) {
      console.error(e);
      toast.error("An error occurred while saving.", { id: "save-file" });
    } finally {
      setIsSaving(false);
    }
  };

  const renderDataRow = (row: any[], rowIndex: number, isHeader: boolean) => {
    let isEditableRow = false;
    if (!isHeader && !fileRecord?.isLockedOriginal) {
      const unitCost = parseFloat(String(row[4])) || 0;
      const remarks = String(row[14] || "").toLowerCase().trim();
      if (unitCost > 0 && remarks !== "completed") {
        isEditableRow = true;
      }
    }

    const rowBg = isHeader ? "#111827" : isEditableRow ? "rgba(30, 41, 59, 0.55)" : "#0d121f";

    return (
      <tr key={rowIndex} style={{ backgroundColor: rowBg }}>
        {(() => {
          const cellsToRender = [];
          for (let c = 0; c < row.length; c++) {
            const cellValue = row[c];
            let colSpan = 1;

            if (isHeader && cellValue !== null && cellValue !== undefined && String(cellValue).trim() !== "") {
              while (
                c + 1 < row.length &&
                (row[c + 1] === null || row[c + 1] === undefined || String(row[c + 1]).trim() === "")
              ) {
                colSpan++;
                c++;
              }
            }

            cellsToRender.push({ cell: cellValue, colSpan, originalColIndex: c - colSpan + 1 });
          }

          return cellsToRender.map(({ cell, colSpan, originalColIndex }) => {
            const colIndex = originalColIndex;
            let isNumeric = false;
            let formattedCell = cell;

            if (!isHeader && typeof cell === "number") {
              isNumeric = true;
              if (colIndex === 6 || colIndex === 13) {
                formattedCell = cell.toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 }) + "%";
              } else if (colIndex === 3 || colIndex === 7) {
                formattedCell = cell.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
              } else {
                formattedCell = cell.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
              }
            } else if (typeof formattedCell === "string") {
              formattedCell = formattedCell.replace(/\n/g, " ").replace(/\r/g, "");
            }

            let isOneLot = false;
            let unitCost = 0;
            let originalQty = 0;
            let isEditableCell = false;
            let itemRemarks = "";
            let thisPeriodAmount = 0;
            let isPreviouslyCompleted = false;

            if (!isHeader) {
              const qtyVal = parseFloat(String(row[7])) || 0;
              const unitVal = String(row[8]).toLowerCase().trim();
              originalQty = parseFloat(String(row[3])) || 0;
              const originalUnit = String(row[2]).toLowerCase().trim();

              isOneLot = (qtyVal === 1 && unitVal === "lot") || (originalQty === 1 && originalUnit === "lot");
              unitCost = parseFloat(String(row[4])) || 0;

              if (originalQty === 0 && unitCost === 0) {
                if (colIndex >= 3 && colIndex <= 13 && parseFloat(String(cell)) === 0) {
                  formattedCell = "";
                }
              } else if (unitCost === 0 && colIndex === 9) {
                formattedCell = "";
              }

              if (isOneLot && colIndex === 7) {
                formattedCell = "1";
              }

              itemRemarks = String(row[14] || "").toLowerCase().trim();
              thisPeriodAmount = parseFloat(String(row[11])) || 0;
              isPreviouslyCompleted = itemRemarks === "completed" && thisPeriodAmount <= 0;

              if (!fileRecord?.isLockedOriginal && unitCost > 0 && !isPreviouslyCompleted) {
                if (isOneLot && colIndex === 9) isEditableCell = true;
                if (!isOneLot && colIndex === 7) isEditableCell = true;
              }
            } else if (isHeader) {
              if (colIndex === 9 && (formattedCell === 0 || String(formattedCell).trim() === "0")) {
                formattedCell = "";
              }
            }

            let isDescription = false;
            try {
              isDescription = data.slice(0, 10).some((r) => String(r[colIndex] || "").toLowerCase().includes("description"));
            } catch {
              /* ignore */
            }

            const targetWidth = WIDTH_MAP[colIndex] || "0%";
            const widthStyle: React.CSSProperties =
              !colSpan || colSpan === 1 ? { width: targetWidth, minWidth: targetWidth, maxWidth: targetWidth } : {};

            let cellContent: React.ReactNode = formattedCell;

            if (!isHeader && isOneLot && colIndex === 9 && unitCost > 0) {
              const monetaryValue = parseFloat(String(cell)) || 0;
              const prevAmount = parseFloat(String(row[10])) || 0;
              const currPeriodAmt = monetaryValue - prevAmount;
              let thisPeriodPercentage = unitCost > 0 ? (currPeriodAmt / unitCost) * 100 : 0;
              thisPeriodPercentage = Math.round(thisPeriodPercentage * 10000) / 10000;

              const cellId = `${rowIndex}-${colIndex}`;
              const isEditing =
                !fileRecord.isLockedOriginal && !isPreviouslyCompleted && (editingCell === cellId || thisPeriodPercentage === 0);

              if (isEditing) {
                const displayValue =
                  editingCell === cellId ? editingValue : thisPeriodPercentage === 0 ? "" : thisPeriodPercentage.toString();
                cellContent = (
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: "4px", width: "100%" }}>
                    <input
                      type="number"
                      className="erp-form-input"
                      style={{
                        width: "70px",
                        height: "30px",
                        padding: "0 6px",
                        textAlign: "right",
                        fontWeight: 700,
                        borderColor: "var(--accent-color)",
                      }}
                      value={displayValue}
                      placeholder="0"
                      step="0.01"
                      autoFocus={editingCell === cellId}
                      onFocus={() => {
                        setEditingCell(cellId);
                        setEditingValue(displayValue);
                      }}
                      onBlur={() => {
                        commitPercentageEdit(rowIndex, editingValue, unitCost);
                        setEditingCell(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === "ArrowDown") {
                          e.preventDefault();
                          commitPercentageEdit(rowIndex, editingValue, unitCost);
                          setEditingCell(null);
                          setSelectedCell({ r: rowIndex + 1, c: colIndex });
                        } else if (e.key === "ArrowUp") {
                          e.preventDefault();
                          commitPercentageEdit(rowIndex, editingValue, unitCost);
                          setEditingCell(null);
                          setSelectedCell({ r: rowIndex - 1, c: colIndex });
                        } else if (e.key === "Escape") {
                          setEditingCell(null);
                        }
                      }}
                      onChange={(e) => setEditingValue(e.target.value)}
                    />
                    <span style={{ fontSize: "0.75rem", fontWeight: 700, color: "#94a3b8" }}>%</span>
                  </div>
                );
              } else {
                cellContent = isPreviouslyCompleted ? (
                  "0"
                ) : (
                  <div
                    style={{
                      width: "100%",
                      minWidth: "40px",
                      textAlign: "right",
                      background: "rgba(0, 240, 255, 0.1)",
                      border: "1px solid rgba(0, 240, 255, 0.35)",
                      padding: "4px 6px",
                      borderRadius: "6px",
                      color: "#e0f2fe",
                      cursor: "text",
                    }}
                    onClick={() => {
                      setEditingCell(cellId);
                      setEditingValue(thisPeriodPercentage === 0 ? "" : thisPeriodPercentage.toString());
                    }}
                    title="Click to edit percentage"
                  >
                    {monetaryValue.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </div>
                );
              }
            } else if (!isHeader && !isOneLot && colIndex === 7 && unitCost > 0) {
              const currentInput = cell !== null && cell !== undefined ? String(cell) : "";
              const encodedQty = parseFloat(currentInput) || 0;

              const cellId = `${rowIndex}-${colIndex}`;
              const isEditing =
                !fileRecord.isLockedOriginal && !isPreviouslyCompleted && (editingCell === cellId || currentInput === "");

              if (isEditing) {
                cellContent = (
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", width: "100%" }}>
                    <input
                      type="number"
                      className="erp-form-input"
                      style={{
                        width: "70px",
                        height: "30px",
                        padding: "0 6px",
                        textAlign: "right",
                        fontWeight: 700,
                        borderColor: "var(--accent-color)",
                      }}
                      value={editingCell === cellId ? editingValue : currentInput}
                      placeholder="0"
                      step="0.01"
                      autoFocus={editingCell === cellId}
                      onFocus={() => {
                        setEditingCell(cellId);
                        setEditingValue(currentInput);
                      }}
                      onBlur={() => {
                        commitQuantityEdit(rowIndex, editingValue, unitCost, originalQty);
                        setEditingCell(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === "ArrowDown") {
                          e.preventDefault();
                          commitQuantityEdit(rowIndex, editingValue, unitCost, originalQty);
                          setEditingCell(null);
                          setSelectedCell({ r: rowIndex + 1, c: colIndex });
                        } else if (e.key === "ArrowUp") {
                          e.preventDefault();
                          commitQuantityEdit(rowIndex, editingValue, unitCost, originalQty);
                          setEditingCell(null);
                          setSelectedCell({ r: rowIndex - 1, c: colIndex });
                        } else if (e.key === "Escape") {
                          setEditingCell(null);
                        }
                      }}
                      onChange={(e) => setEditingValue(e.target.value)}
                    />
                  </div>
                );
              } else {
                cellContent = isPreviouslyCompleted ? (
                  "0"
                ) : (
                  <div
                    style={{
                      width: "100%",
                      minWidth: "40px",
                      textAlign: "right",
                      background: "rgba(0, 240, 255, 0.1)",
                      border: "1px solid rgba(0, 240, 255, 0.35)",
                      padding: "4px 6px",
                      borderRadius: "6px",
                      color: "#e0f2fe",
                      fontWeight: 700,
                      cursor: "text",
                      whiteSpace: "nowrap",
                    }}
                    onClick={() => {
                      setEditingCell(cellId);
                      setEditingValue(currentInput);
                    }}
                    title="Click to edit quantity"
                  >
                    {encodedQty.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </div>
                );
              }
            }

            const isSelected = selectedCell?.r === rowIndex && selectedCell?.c === colIndex;
            const sharedStyle: React.CSSProperties = {
              border: "1px solid rgba(148, 163, 184, 0.22)",
              padding: isHeader && rowIndex === 0 ? "0 8px" : "6px 8px",
              textAlign: isHeader ? "center" : isNumeric ? "right" : "left",
              color: isHeader ? "#cbd5e1" : isNumeric ? "#93c5fd" : "#f1f5f9",
              fontVariantNumeric: isNumeric ? "tabular-nums" : undefined,
              fontFamily: isNumeric ? "monospace" : undefined,
              fontSize: isHeader ? "0.7rem" : "0.74rem",
              fontWeight: isHeader ? 700 : 400,
              textTransform: isHeader ? "uppercase" : undefined,
              letterSpacing: isHeader ? "0.04em" : undefined,
              whiteSpace: isHeader ? "nowrap" : isDescription ? "normal" : "nowrap",
              wordBreak: isDescription ? "break-word" : undefined,
              overflow: isDescription ? undefined : "hidden",
              textOverflow: isDescription ? undefined : "ellipsis",
              backgroundColor: isHeader
                ? "#111827"
                : isSelected
                  ? "rgba(0, 240, 255, 0.16)"
                  : isEditableCell
                    ? "rgba(30, 58, 138, 0.35)"
                    : undefined,
              boxShadow: isSelected
                ? "inset 0 0 0 2px #22d3ee"
                : isEditableCell
                  ? "inset 0 0 0 1px rgba(56, 189, 248, 0.45)"
                  : undefined,
              ...widthStyle,
              ...(isHeader
                ? {
                    position: "sticky",
                    top: rowIndex === 0 ? "0px" : "41px",
                    zIndex: rowIndex === 0 ? 40 : 39,
                    height: rowIndex === 0 ? "41px" : "auto",
                  }
                : {}),
            };

            if (isHeader) {
              return (
                <th
                  key={colIndex}
                  colSpan={colSpan}
                  onClick={() => setSelectedCell({ r: rowIndex, c: colIndex })}
                  style={sharedStyle}
                >
                  {cellContent}
                </th>
              );
            }

            return (
              <td
                key={colIndex}
                colSpan={colSpan}
                onClick={() => setSelectedCell({ r: rowIndex, c: colIndex })}
                style={sharedStyle}
              >
                {cellContent}
              </td>
            );
          });
        })()}
      </tr>
    );
  };

  if (!mounted) return null;

  let grandTotalCost = 0;
  let grandTotalPrevious = 0;
  let grandTotalThisPeriod = 0;
  let grandTotalToDate = 0;

  let totalProjectCostIndex = data.findIndex((r) => String(r[1]).toUpperCase().includes("TOTAL PROJECT COST"));
  if (totalProjectCostIndex === -1) totalProjectCostIndex = data.length;

  for (let i = 2; i < totalProjectCostIndex; i++) {
    const row = data[i];
    if (!row) continue;
    const unitCost = parseFloat(String(row[4])) || 0;
    if (unitCost > 0) {
      grandTotalCost += parseFloat(String(row[5])) || 0;
      grandTotalPrevious += parseFloat(String(row[10])) || 0;
      grandTotalThisPeriod += parseFloat(String(row[11])) || 0;
      grandTotalToDate += parseFloat(String(row[12])) || 0;
    }
  }

  const grandToDatePercentage = grandTotalCost > 0 ? (grandTotalToDate / grandTotalCost) * 100 : 0;

  return (
    <div
      data-testid="accomplishment-data-grid"
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        borderRadius: "12px",
        backgroundColor: "var(--bg-secondary)",
        display: "flex",
        flexDirection: "column",
        border: "1px solid var(--glass-border)",
        overflow: "hidden",
      }}
    >
      {/* Toolbar Header */}
      <div
        style={{
          minHeight: "56px",
          backgroundColor: "rgba(9, 13, 22, 0.92)",
          borderBottom: "1px solid var(--glass-border)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "8px 16px",
          gap: "12px",
          flexWrap: "wrap",
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "12px", minWidth: 0 }}>
          <div
            style={{
              width: "34px",
              height: "34px",
              borderRadius: "8px",
              background: "rgba(0, 240, 255, 0.12)",
              border: "1px solid rgba(0, 240, 255, 0.3)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--accent-color)",
              flexShrink: 0,
            }}
          >
            <FiFileText size={18} />
          </div>
          <div style={{ minWidth: 0 }}>
            <h2
              style={{
                color: "var(--text-primary)",
                fontWeight: 700,
                fontSize: "0.92rem",
                margin: 0,
                lineHeight: 1.25,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {fileRecord.fileName}
            </h2>
            <p style={{ color: "var(--text-secondary)", fontSize: "0.75rem", margin: 0 }}>
              Native Data Grid View (Synced with BOQ)
            </p>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          {!fileRecord.isLockedOriginal && (
            <>
              <button
                type="button"
                onClick={() => handleSave(true)}
                disabled={isSaving}
                className="erp-btn erp-btn-danger erp-btn-sm"
                title="Lock and Finalize"
              >
                <FiLock size={15} />
                <span>Lock</span>
              </button>
              <button
                type="button"
                onClick={() => handleSave(false)}
                disabled={isSaving}
                className="erp-btn erp-btn-primary erp-btn-sm"
                title="Save Changes"
              >
                <FiSave size={15} />
                <span>{isSaving ? "Saving..." : "Save"}</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              if (onClose) onClose();
              else router.push("/accomplishments");
            }}
            className="erp-btn erp-btn-secondary erp-btn-sm"
            title="Close Viewer"
          >
            <FiX size={15} />
            <span>Close</span>
          </button>
        </div>
      </div>

      {/* Grid Surface */}
      <div
        style={{
          flex: 1,
          backgroundColor: "#090d16",
          padding: "14px",
          position: "relative",
          display: "flex",
          flexDirection: "column",
          minHeight: 0,
        }}
      >
        {isLoading ? (
          <div
            style={{
              width: "100%",
              height: "100%",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--text-secondary)",
              gap: "12px",
            }}
          >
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
            <span style={{ fontSize: "0.86rem" }}>Extracting data from file...</span>
          </div>
        ) : (
          <div
            style={{
              flex: 1,
              border: "1px solid var(--glass-border)",
              borderRadius: "10px",
              backgroundColor: "#0d121f",
              position: "relative",
              overflow: "auto",
            }}
          >
            <table
              style={{
                width: "100%",
                minWidth: "1400px",
                borderCollapse: "separate",
                borderSpacing: 0,
                tableLayout: "fixed",
                color: "#e2e8f0",
              }}
            >
              <colgroup>
                {Array.from({ length: 15 }).map((_, i) => (
                  <col key={i} style={{ width: WIDTH_MAP[i] || "0%" }} />
                ))}
              </colgroup>
              <thead style={{ position: "sticky", top: 0, zIndex: 30, backgroundColor: "#111827" }}>
                {data.slice(0, 2).map((row, rowIndex) => renderDataRow(row, rowIndex, true))}
              </thead>
              <tbody>
                {data.slice(2).map((row, rowIndex) => renderDataRow(row, rowIndex + 2, false))}
                {data.length === 0 && (
                  <tr>
                    <td
                      colSpan={15}
                      style={{ padding: "40px 16px", textAlign: "center", color: "var(--text-muted)", fontStyle: "italic" }}
                    >
                      No data found or file format unrecognized.
                    </td>
                  </tr>
                )}
              </tbody>
              <tfoot
                style={{
                  position: "sticky",
                  bottom: 0,
                  zIndex: 30,
                  backgroundColor: "#111827",
                  boxShadow: "0 -4px 10px rgba(0, 0, 0, 0.35)",
                }}
              >
                <tr>
                  <td
                    colSpan={5}
                    style={{
                      padding: "10px 12px",
                      textAlign: "right",
                      fontWeight: 700,
                      color: "#e2e8f0",
                      borderTop: "1px solid rgba(0, 240, 255, 0.3)",
                      fontSize: "0.78rem",
                    }}
                  >
                    GRAND TOTAL:
                  </td>
                  <td
                    style={{
                      padding: "10px 12px",
                      textAlign: "right",
                      fontWeight: 700,
                      color: "#93c5fd",
                      borderTop: "1px solid rgba(0, 240, 255, 0.3)",
                      fontVariantNumeric: "tabular-nums",
                      fontSize: "0.78rem",
                    }}
                  >
                    {grandTotalCost.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                  <td colSpan={4} style={{ padding: "10px 12px", borderTop: "1px solid rgba(0, 240, 255, 0.3)" }} />
                  <td
                    style={{
                      padding: "10px 12px",
                      textAlign: "right",
                      fontWeight: 700,
                      color: "#fde047",
                      borderTop: "1px solid rgba(0, 240, 255, 0.3)",
                      fontVariantNumeric: "tabular-nums",
                      fontSize: "0.78rem",
                    }}
                  >
                    {grandTotalPrevious.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                  <td
                    style={{
                      padding: "10px 12px",
                      textAlign: "right",
                      fontWeight: 700,
                      color: "#6ee7b7",
                      borderTop: "1px solid rgba(0, 240, 255, 0.3)",
                      fontVariantNumeric: "tabular-nums",
                      fontSize: "0.78rem",
                    }}
                  >
                    {grandTotalThisPeriod.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                  <td
                    style={{
                      padding: "10px 12px",
                      textAlign: "right",
                      fontWeight: 700,
                      color: "#c4b5fd",
                      borderTop: "1px solid rgba(0, 240, 255, 0.3)",
                      fontVariantNumeric: "tabular-nums",
                      fontSize: "0.78rem",
                    }}
                  >
                    {grandTotalToDate.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                  <td
                    style={{
                      padding: "10px 12px",
                      textAlign: "right",
                      fontWeight: 700,
                      color: "#22d3ee",
                      borderTop: "1px solid rgba(0, 240, 255, 0.3)",
                      fontVariantNumeric: "tabular-nums",
                      fontSize: "0.78rem",
                    }}
                  >
                    {grandToDatePercentage.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%
                  </td>
                  <td style={{ padding: "10px 12px", borderTop: "1px solid rgba(0, 240, 255, 0.3)" }} />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
