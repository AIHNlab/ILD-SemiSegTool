import React, { useState } from 'react';
import { Dialog, ButtonEnums } from '@ohif/ui';

// Export the current segmentation as DICOM SEG (utils/dicomSegExport.js):
// download the .dcm file, or store it next to the scan in the user's own
// study list (Orthanc), where OHIF, 3D Slicer, PACS, ... can open it.
type Where = 'download' | 'store';

const CHOICES: { id: Where; label: string; hint: string }[] = [
  { id: 'store', label: 'Save to study list', hint: 'stored in your Orthanc next to the scan' },
  { id: 'download', label: 'Download .dcm file', hint: 'saved to this computer' },
];

// The two destinations as radio buttons; `choice.current` holds the pick.
function ExportChoice({ choice }: { choice: { current: Where } }) {
  const [where, setWhere] = useState<Where>(choice.current);
  return (
    <div className="mt-3 flex flex-col gap-2">
      {CHOICES.map((c) => (
        <label key={c.id} className="flex cursor-pointer items-center gap-2">
          <input
            type="radio"
            name="dicom-seg-export-where"
            checked={where === c.id}
            onChange={() => {
              choice.current = c.id;
              setWhere(c.id);
            }}
          />
          <span>{c.label}</span>
          <span className="text-sm text-gray-400">- {c.hint}</span>
        </label>
      ))}
    </div>
  );
}

function exportDicomSegDialog(uiDialogService, { classes, seriesDescription }, onExport: (where: Where) => void) {
  const dialogId = 'monai-label-export-dicom-seg';
  const choice: { current: Where } = { current: 'store' };

  uiDialogService.create({
    id: dialogId,
    centralize: true,
    isDraggable: false,
    showOverlay: true,
    content: Dialog,
    contentProps: {
      title: 'Export DICOM SEG',
      noCloseButton: true,
      onClose: () => uiDialogService.dismiss({ id: dialogId }),
      actions: [
        { id: 'cancel', text: 'Cancel', type: ButtonEnums.type.secondary },
        { id: 'export', text: 'Export', type: ButtonEnums.type.primary },
      ],
      onSubmit: ({ action }) => {
        uiDialogService.dismiss({ id: dialogId });
        if (action.id === 'export') {
          onExport(choice.current);
        }
      },
      body: () => (
        <div className="bg-primary-dark p-4 text-white">
          <table>
            <tbody>
              <tr>
                <td className="pr-4 align-top text-gray-400">Scan:</td>
                <td>{seriesDescription || '—'}</td>
              </tr>
              <tr>
                <td className="pr-4 align-top text-gray-400">Classes:</td>
                <td>{classes.join(', ')}</td>
              </tr>
            </tbody>
          </table>
          <ExportChoice choice={choice} />
          <p className="mt-3 text-sm text-gray-400">
            A standard DICOM Segmentation (one segment per class, with DICOM / SNOMED codes),
            linked to this scan.
          </p>
        </div>
      ),
    },
  });
}

export default exportDicomSegDialog;
