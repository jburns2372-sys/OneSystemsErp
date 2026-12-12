'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { toast } from 'sonner';
import { FiDownload } from 'react-icons/fi';
import { generateProgressBillingAction } from '@/app/actions/progressBillingActions';

interface UnbilledAccomplishment {
  id: string;
  billingPeriod: string;
  accomplishmentDate: Date | string;
  approvedAmount: number | null;
}

interface ProjectBillingInfo {
  name: string;
  retentionPercentage: number;
  withholdingTaxPercentage: number;
  advanceRecoupmentMethod: string;
  contractAmount: number;
}

export default function ProgressBillingGenerator({
  projectId,
  unbilledAccomplishments,
  projectInfo,
}: {
  projectId: string;
  unbilledAccomplishments: UnbilledAccomplishment[];
  projectInfo: ProjectBillingInfo;
}) {
  const router = useRouter();
  const [selectedAccs, setSelectedAccs] = useState<string[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);

  const toggleAcc = (id: string) => {
    setSelectedAccs((prev) => (prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]));
  };

  const selectedGross = unbilledAccomplishments
    .filter((a) => selectedAccs.includes(a.id))
    .reduce((sum, a) => sum + Number(a.approvedAmount || 0), 0);
  const estRetention = (selectedGross * Number(projectInfo.retentionPercentage || 0)) / 100;
  const estWht = (selectedGross * Number(projectInfo.withholdingTaxPercentage || 0)) / 100;
  const estNet = Math.max(0, selectedGross - estRetention - estWht);

  const handleGenerate = async () => {
    if (selectedAccs.length === 0) return toast.error('Please select at least one approved accomplishment to bill.');

    setIsGenerating(true);
    try {
      const result = await generateProgressBillingAction({
        projectId,
        accomplishmentIds: selectedAccs,
      });

      if (!result.success) {
        toast.error(result.error || 'Failed to generate progress billing.');
        return;
      }

      toast.success(`Progress Billing ${result.billingNumber} created (Net Due: PHP ${result.netAmountDue.toLocaleString('en-PH', { minimumFractionDigits: 2 })}).`);
      router.push(`/projects/${projectId}?tab=billing`);
      router.refresh();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to generate billing.');
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
      <div className="p-6 border-b border-gray-200 flex flex-col md:flex-row gap-6">
        <div className="w-full md:w-2/3">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Select Approved Accomplishments to Bill</h2>
          {unbilledAccomplishments.length === 0 ? (
            <div className="p-4 rounded-lg border border-dashed border-gray-300 bg-gray-50 text-sm text-gray-600 space-y-2">
              <p>No unbilled approved accomplishments are available for this project yet.</p>
              <Link
                href={`/accomplishments/${projectId}/new`}
                className="inline-block text-blue-600 font-medium hover:underline"
              >
                Record an Accomplishment &rarr;
              </Link>
            </div>
          ) : (
            <div className="space-y-3">
              {unbilledAccomplishments.map((acc) => (
                <label
                  key={acc.id}
                  className={`flex items-start p-4 border rounded-lg cursor-pointer transition ${
                    selectedAccs.includes(acc.id) ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:bg-gray-50'
                  }`}
                >
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                    checked={selectedAccs.includes(acc.id)}
                    onChange={() => toggleAcc(acc.id)}
                  />
                  <div className="ml-3 flex-1">
                    <div className="flex justify-between">
                      <p className="text-sm font-medium text-gray-900">Period: {acc.billingPeriod}</p>
                      <p className="text-sm font-semibold text-gray-900">
                        {new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(acc.approvedAmount || 0)}
                      </p>
                    </div>
                    <p className="text-xs text-gray-500 mt-1">
                      Date: {new Date(acc.accomplishmentDate).toLocaleDateString()}
                    </p>
                  </div>
                </label>
              ))}
            </div>
          )}
        </div>

        <div className="w-full md:w-1/3">
          <div className="bg-gray-50 p-5 rounded-lg border border-gray-200 h-full flex flex-col justify-between">
            <div>
              <h3 className="font-semibold text-gray-900 mb-3">Project Billing Summary</h3>
              <ul className="text-sm text-gray-600 space-y-2">
                <li className="flex justify-between">
                  <span>Selected Gross:</span>
                  <span className="font-medium text-gray-900">
                    {new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(selectedGross)}
                  </span>
                </li>
                <li className="flex justify-between">
                  <span>Retention ({projectInfo.retentionPercentage}%):</span>
                  <span className="font-medium text-gray-900">
                    -{new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(estRetention)}
                  </span>
                </li>
                <li className="flex justify-between">
                  <span>Withholding Tax ({projectInfo.withholdingTaxPercentage}%):</span>
                  <span className="font-medium text-gray-900">
                    -{new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(estWht)}
                  </span>
                </li>
                <li className="flex justify-between pt-2 border-t border-gray-200 font-semibold text-gray-900">
                  <span>Estimated Net Due:</span>
                  <span>
                    {new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(estNet)}
                  </span>
                </li>
                <li className="flex justify-between text-xs text-gray-500 pt-1">
                  <span>Recoupment Method:</span>
                  <span>{projectInfo.advanceRecoupmentMethod}</span>
                </li>
              </ul>
            </div>

            <div className="mt-6 pt-4 border-t border-gray-200">
              <button
                onClick={handleGenerate}
                disabled={isGenerating || selectedAccs.length === 0}
                className="w-full flex justify-center items-center py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50"
              >
                {isGenerating ? (
                  'Persisting Progress Billing...'
                ) : (
                  <>
                    <FiDownload className="mr-2 h-4 w-4" />
                    Generate Progress Billing
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
