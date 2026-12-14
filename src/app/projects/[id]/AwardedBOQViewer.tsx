'use client';

import { useState } from 'react';

interface AwardedBOQViewerProps {
  projectId: string;
  htmlTable: string;
  consolidatedHtmlTable?: string;
  originalFileUrl?: string;
  projectName?: string;
}

export default function AwardedBOQViewer({ projectId, htmlTable, consolidatedHtmlTable, originalFileUrl, projectName }: AwardedBOQViewerProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isConsolidatedView, setIsConsolidatedView] = useState(false);

  return (
    <div className={isFullscreen ? "fullscreen-wrapper" : "normal-wrapper"}>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginBottom: '10px', flexWrap: 'wrap' }}>

        {consolidatedHtmlTable && (
          <button
            onClick={() => setIsConsolidatedView(!isConsolidatedView)}
            className="btn-primary"
            style={{
              background: isConsolidatedView ? 'linear-gradient(135deg, var(--accent-color) 0%, #0891b2 100%)' : 'transparent',
              color: isConsolidatedView ? '#fff' : 'var(--accent-color)',
              borderColor: 'var(--accent-color)',
              fontWeight: 'bold',
              zIndex: 10000
            }}
          >
            {isConsolidatedView ? 'View Raw Awarded BOQ' : '⚙️ Consolidated BOQ (For Schedule)'}
          </button>
        )}
        <button 
          onClick={() => setIsFullscreen(!isFullscreen)}
          className="btn-secondary"
          style={{ 
            backgroundColor: isFullscreen ? 'var(--accent-color)' : 'transparent', 
            color: isFullscreen ? '#000' : 'var(--accent-color)',
            borderColor: 'var(--accent-color)',
            fontWeight: 'bold',
            zIndex: 10000
          }}
        >
          {isFullscreen ? 'Exit Full Screen' : '⛶ Maximize'}
        </button>
      </div>

      <div className="table-scroll-container">
        <style dangerouslySetInnerHTML={{__html: `
          .fullscreen-wrapper {
            position: fixed;
            top: 0; left: 0; right: 0; bottom: 0;
            background-color: var(--bg-dark);
            z-index: 9999;
            padding: 20px;
            display: flex;
            flex-direction: column;
          }
          .normal-wrapper {
            position: relative;
            background-color: rgba(15, 23, 42, 0.82);
            border: 1px solid rgba(148, 163, 184, 0.22);
            padding: 15px;
            border-radius: 10px;
          }
          .table-scroll-container {
            overflow: auto;
            flex-grow: 1;
            max-height: ${isFullscreen ? 'calc(100vh - 80px)' : '620px'};
            border: 1px solid rgba(148, 163, 184, 0.22);
            border-radius: 8px;
          }
          .excel-table-wrapper table { 
            border-collapse: separate; 
            border-spacing: 0;
            width: 100%; 
            color: #e2e8f0; 
            font-size: 0.84rem; 
            background: #0f172a;
            table-layout: auto;
          }
          .excel-table-wrapper thead th {
            position: sticky;
            top: 0;
            background: #020617 !important;
            color: #7dd3fc !important;
            font-weight: 700;
            z-index: 3;
            border: 1px solid rgba(148, 163, 184, 0.22);
            padding: 8px 10px;
            text-align: left;
          }
          .excel-table-wrapper td, .excel-table-wrapper th { 
            border: 1px solid rgba(148, 163, 184, 0.16); 
            padding: 7px 10px; 
            white-space: normal;
            word-wrap: break-word;
            vertical-align: top;
          }
          .excel-table-wrapper tbody tr:hover td {
            background: rgba(56, 189, 248, 0.08);
          }
          .excel-table-wrapper tr td:first-child {
            position: sticky;
            left: 0;
            background: #0b1220;
            font-weight: 600;
            z-index: 1;
            box-shadow: 2px 0 4px rgba(0,0,0,0.28);
          }
        `}} />
        {htmlTable ? (
          <div 
            className="excel-table-wrapper"
            dangerouslySetInnerHTML={{ __html: isConsolidatedView && consolidatedHtmlTable ? consolidatedHtmlTable : htmlTable }} 
          />
        ) : (
          <div
            style={{
              padding: '28px 20px',
              textAlign: 'center',
              backgroundColor: 'rgba(2, 6, 23, 0.65)',
              borderRadius: '8px',
              color: '#cbd5e1',
            }}
          >
            <h3 style={{ color: '#fde68a', margin: '0 0 8px', fontSize: '1rem' }}>
              No Published Workspace BOQ Rows Yet
            </h3>
            <p style={{ color: '#94a3b8', margin: 0, fontSize: '0.84rem' }}>
              Review the extracted Draft Working BOQ or reprocess an existing uploaded document from Source Documents, then reconcile the official contract amount to publish.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
