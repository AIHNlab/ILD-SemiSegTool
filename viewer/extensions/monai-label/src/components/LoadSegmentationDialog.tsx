import React, { useState } from 'react';
import { Dialog, ButtonEnums } from '@ohif/ui';

export type SavedSegmentation = {
  tag: string;
  model?: string;
  classes?: string[];
  // The tabs' result tables at save time, by tab name (MonaiLabelPanel).
  results?: Record<string, any>;
  // Saved after a hand (brush) edit - for the report's summary.
  editedByHand?: boolean;
  savedAt: Date | null;
};

// A DICOM SEG series in the study that references the open scan (e.g. one
// exported from here with "Save to study list", or made by another tool).
export type StudyDicomSeg = {
  displaySetInstanceUID: string;
  description: string;
  date: Date | null;
  segments: string[];
};

type Handlers = {
  onLoad: (save: SavedSegmentation) => void;
  // Several saves layered into one (the server stacks them by size).
  onLoadMerged: (saves: SavedSegmentation[]) => void;
  onDownload: (save: SavedSegmentation) => void;
  onDelete: (save: SavedSegmentation) => void;
  // The ticked saves, all deleted (one confirmation).
  onDeleteMany: (saves: SavedSegmentation[]) => void;
  onLoadFile: () => void;
  onLoadDicomSeg?: (seg: StudyDicomSeg) => void;
};

const DIALOG_ID = 'monai-label-load-segmentation';

const btn = 'rounded px-2 py-0.5 text-xs leading-5 transition-opacity hover:opacity-85 disabled:cursor-default disabled:opacity-35';
const iconBtn =
  'inline-flex h-6 w-6 items-center justify-center rounded text-gray-400 hover:bg-white/10 hover:text-white';
const th = 'px-2 py-1.5 text-left text-[11px] font-medium uppercase tracking-wide text-gray-500';
const td = 'px-2 py-1.5';

const fmtDate = (d: Date | null) =>
  d
    ? d.toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '–';

// "Left lower lobe (LLL)" -> "LLL"; names without an abbreviation stay as they are.
const shortClass = (name: string) => /\(([A-Za-z0-9]{2,5})\)\s*$/.exec(name)?.[1] || name;

const DownloadIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="7 10 12 15 17 10" />
    <line x1="12" y1="15" x2="12" y2="3" />
  </svg>
);
const TrashIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    <path d="M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
  </svg>
);

const confirmDelete = (n: number) =>
  window.confirm(`Delete ${n === 1 ? 'this saved segmentation' : `${n} saved segmentations`} from the server? This cannot be undone.`);

// The list of saves. Ticked saves can be loaded together (layered) or deleted.
function SavesTable({ saves, handlers, close, run, loadedTags }) {
  // Ticked saves (the server decides the layering - largest underneath).
  // Starts with what's on screen now if that's a merge, so it can be adjusted
  // and loaded again.
  const [picked, setPicked] = useState<string[]>(() =>
    loadedTags.length > 1 ? loadedTags.filter(tag => saves.some(s => s.tag === tag)) : []
  );
  const toggle = (tag: string) =>
    setPicked(p => (p.includes(tag) ? p.filter(t => t !== tag) : [...p, tag]));
  const pickedSaves = picked.map(tag => saves.find(s => s.tag === tag)).filter(Boolean);
  const n = pickedSaves.length;
  const allPicked = saves.length > 0 && n === saves.length;
  const toggleAll = () => setPicked(allPicked ? [] : saves.map(s => s.tag));

  return (
    <>
      <div className="mb-2 flex items-center gap-2 rounded bg-white/5 px-2 py-1.5">
        <span className="mr-auto text-xs text-gray-400">
          {n ? `${n} of ${saves.length} selected` : `${saves.length} saved segmentation${saves.length === 1 ? '' : 's'}`}
        </span>
        <button className={`${btn} bg-white/10`} onClick={toggleAll}>
          {allPicked ? 'Clear selection' : 'Select all'}
        </button>
        <button
          className={`${btn} bg-primary-main`}
          disabled={n < 2}
          title="Layers the selected saves into one view: larger segmentations underneath, more detailed ones on top (e.g. lung below the ILD classes, airways on top)."
          onClick={run(() => handlers.onLoadMerged(pickedSaves))}
        >
          Load together
        </button>
        <button
          className={`${btn} bg-red-800`}
          disabled={n === 0}
          onClick={() => {
            if (confirmDelete(n)) {
              close();
              handlers.onDeleteMany(pickedSaves);
            }
          }}
        >
          Delete{n ? ` (${n})` : ''}
        </button>
      </div>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-white/10">
            <th className={`${th} w-6`}>
              <input
                type="checkbox"
                className="align-middle"
                checked={allPicked}
                ref={el => {
                  if (el) {
                    el.indeterminate = n > 0 && !allPicked;
                  }
                }}
                onChange={toggleAll}
                title={allPicked ? 'Clear selection' : 'Select all'}
              />
            </th>
            <th className={th}>Saved</th>
            <th className={th}>Model</th>
            <th className={th}>Classes</th>
            <th className={th} />
          </tr>
        </thead>
        <tbody>
          {saves.map(save => {
            const ticked = picked.includes(save.tag);
            const classes: string[] = save.classes || [];
            return (
              <tr
                key={save.tag}
                className={`border-b border-white/5 hover:bg-white/5 ${ticked ? 'bg-white/5' : ''}`}
              >
                <td className={td}>
                  <input type="checkbox" className="align-middle" checked={ticked} onChange={() => toggle(save.tag)} />
                </td>
                <td className={`${td} whitespace-nowrap`}>
                  {fmtDate(save.savedAt)}
                  {loadedTags.includes(save.tag) && (
                    <span className="bg-primary-main/30 text-primary-light ml-2 rounded px-1 text-[10px] uppercase" title="Currently loaded in the viewer">
                      loaded
                    </span>
                  )}
                </td>
                <td className={`${td} whitespace-nowrap text-gray-300`}>{save.model || 'manual'}</td>
                <td className={`${td} max-w-[22rem] truncate text-gray-300`} title={classes.join(', ')}>
                  {classes.length ? classes.map(shortClass).join(', ') : '–'}
                </td>
                <td className={`${td} whitespace-nowrap text-right`}>
                  <button className={`${btn} bg-primary-main mr-1`} onClick={run(() => handlers.onLoad(save))}>
                    Load
                  </button>
                  <button className={iconBtn} title="Download (.nrrd)" aria-label="Download" onClick={() => handlers.onDownload(save)}>
                    <DownloadIcon />
                  </button>
                  <button
                    className={`${iconBtn} hover:text-red-400`}
                    title="Delete"
                    aria-label="Delete"
                    onClick={() => {
                      if (confirmDelete(1)) {
                        close();
                        handlers.onDelete(save);
                      }
                    }}
                  >
                    <TrashIcon />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

function DicomSegTable({ segs, handlers, run }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-white/10">
          <th className={th}>Series</th>
          <th className={th}>Created</th>
          <th className={th}>Segments</th>
          <th className={th} />
        </tr>
      </thead>
      <tbody>
        {segs.map((seg: StudyDicomSeg) => (
          <tr key={seg.displaySetInstanceUID} className="border-b border-white/5 hover:bg-white/5">
            <td className={`${td} max-w-[16rem] truncate`} title={seg.description}>{seg.description || 'DICOM SEG'}</td>
            <td className={`${td} whitespace-nowrap text-gray-300`}>{fmtDate(seg.date)}</td>
            <td className={`${td} max-w-[22rem] truncate text-gray-300`} title={seg.segments.join(', ')}>
              {seg.segments.length ? seg.segments.map(shortClass).join(', ') : '–'}
            </td>
            <td className={`${td} whitespace-nowrap text-right`}>
              <button className={`${btn} bg-primary-main`} onClick={run(() => handlers.onLoadDicomSeg(seg))}>
                Load
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// Lists this series' segmentations saved on the server (newest first), with
// Load / Download / Delete for each, plus loading a .nrrd file from the computer.
// loadedTags: the save(s) currently shown in the viewer (marked, and ticked if
// it's a merge).
function loadSegmentationDialog(
  uiDialogService,
  saves: SavedSegmentation[],
  handlers: Handlers,
  loadedTags: string[] = [],
  dicomSegs: StudyDicomSeg[] = []
) {
  const close = () => uiDialogService.dismiss({ id: DIALOG_ID });
  const run = (fn: () => void) => () => {
    close();
    fn();
  };

  uiDialogService.create({
    id: DIALOG_ID,
    centralize: true,
    isDraggable: false,
    showOverlay: true,
    content: Dialog,
    contentProps: {
      title: 'Load Segmentation',
      noCloseButton: false,
      onClose: close,
      actions: [
        { id: 'file', text: 'From a file on this computer…', type: ButtonEnums.type.secondary },
        { id: 'cancel', text: 'Close', type: ButtonEnums.type.primary },
      ],
      onSubmit: ({ action }) => {
        close();
        if (action.id === 'file') {
          handlers.onLoadFile();
        }
      },
      body: () => (
        <div className="bg-primary-dark max-h-[60vh] overflow-y-auto p-3 text-white">
          {saves.length === 0 ? (
            <p className="py-2 text-sm text-gray-400">No segmentations saved for this series yet.</p>
          ) : (
            <SavesTable saves={saves} handlers={handlers} close={close} run={run} loadedTags={loadedTags} />
          )}
          {dicomSegs.length > 0 && handlers.onLoadDicomSeg && (
            <>
              <h3 className="mt-5 mb-1 text-xs font-medium uppercase tracking-wide text-gray-400">DICOM SEG in this study</h3>
              <DicomSegTable segs={dicomSegs} handlers={handlers} run={run} />
            </>
          )}
        </div>
      ),
    },
  });
}

export default loadSegmentationDialog;
