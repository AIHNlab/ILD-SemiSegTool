// DICOM SEG export of the panel's segmentation - a standard Segmentation
// object (BINARY, one segment per class) that PACS, OHIF, 3D Slicer,
// highdicom / pydicom-seg and other tools can open.
//
// Built on the same dcmjs encoder as OHIF's own "Export DICOM SEG"
// (extensions/cornerstone-dicom-seg), but fixes where that one falls short for
// this app:
// - Each class gets a real coded meaning (DICOM / SNOMED CT codes) instead of
//   the generic "Tissue" OHIF gives every segment: lung, each lobe (with its
//   left / right modifier), trachea, bronchi, fissures, and the ILD patterns
//   that have a DICOM code (ground glass, reticular, honeycomb).
// - Segments made by an AI model are marked SEMIAUTOMATIC with the model's
//   name (OHIF marks everything "MANUAL / OHIF Brush").
// - Slices are put in dcmjs's own frame order before encoding (it sorts the
//   CT slices by position and numbers frames in that order); OHIF passes them
//   in loading order and relies on that matching.
// - The CT pixels are not copied: dcmjs only needs the slices' DICOM header
//   (positions, UIDs) - OHIF's version copies every CT slice's pixels first
//   (hundreds of MB for a chest CT).
// - Only classes that have voxels are written.

import dcmjs from 'dcmjs';
import { generateSegmentation } from '@cornerstonejs/adapters/cornerstone3D/Segmentation/generateSegmentation';

const code = (CodeValue, CodingSchemeDesignator, CodeMeaning) => ({ CodeValue, CodingSchemeDesignator, CodeMeaning });

// Segment categories (CID 7150).
const ANATOMY = code('123037004', 'SCT', 'Anatomical Structure');
const ABNORMAL = code('49755003', 'SCT', 'Morphologically Abnormal Structure');
const TISSUE = code('85756007', 'SCT', 'Tissue');

const LEFT = code('7771000', 'SCT', 'Left');
const RIGHT = code('24028007', 'SCT', 'Right');

const LUNG = code('39607008', 'SCT', 'Lung');
const UPPER_LOBE = code('45653009', 'SCT', 'Upper lobe of lung');
const LOWER_LOBE = code('90572001', 'SCT', 'Lower lobe of lung');
const FISSURE = code('278983006', 'SCT', 'Fissure of lung');

// Class name -> [category, type, type modifier]. Codes checked against
// pydicom's DICOM code dictionary (pydicom.sr) and DICOM PS3.16 CIDs
// 6103 / 6104 (chest CT findings). Classes with no standard code found
// (consolidation, emphysema, bronchiectasis, "healthy") are written as lung
// tissue - their exact name stays in the segment label and description.
export const SEGMENT_CODES = {
  lung: [ANATOMY, LUNG],
  'Left upper lobe (LUL)': [ANATOMY, UPPER_LOBE, LEFT],
  'Left lower lobe (LLL)': [ANATOMY, LOWER_LOBE, LEFT],
  'Right upper lobe (RUL)': [ANATOMY, UPPER_LOBE, RIGHT],
  'Right middle lobe (RML)': [ANATOMY, code('72481006', 'SCT', 'Middle lobe of right lung')],
  'Right lower lobe (RLL)': [ANATOMY, LOWER_LOBE, RIGHT],
  'Left oblique fissure': [ANATOMY, FISSURE, LEFT],
  'Right oblique fissure': [ANATOMY, FISSURE, RIGHT],
  'Right horizontal fissure': [ANATOMY, FISSURE, RIGHT],
  airway: [ANATOMY, code('89187006', 'SCT', 'Airway structure')],
  trachea: [ANATOMY, code('44567001', 'SCT', 'Trachea')],
  bronchi: [ANATOMY, code('955009', 'SCT', 'Bronchus')],
  ggo: [ABNORMAL, code('112120', 'DCM', 'Ground glass opacity')],
  reticulation: [ABNORMAL, code('112113', 'DCM', 'Reticular pattern')],
  honeycombing: [ABNORMAL, code('112106', 'DCM', 'Honeycomb pattern')],
  reticulation_ggo: [ABNORMAL, code('112004', 'DCM', 'Abnormal interstitial pattern')],
  healthy: [TISSUE, LUNG],
  consolidation: [TISSUE, LUNG],
  emphysema: [TISSUE, LUNG],
  bronchiectasis: [TISSUE, LUNG],
};

// The order dcmjs puts slices in (normalizers ImageNormalizer): by distance
// along the slice normal from the first slice, largest first.
function dcmjsFrameOrder(instances) {
  const iop = instances[0].ImageOrientationPatient.map(Number);
  const [r, c] = [iop.slice(0, 3), iop.slice(3, 6)];
  const n = [r[1] * c[2] - r[2] * c[1], r[2] * c[0] - r[0] * c[2], r[0] * c[1] - r[1] * c[0]];
  const p0 = instances[0].ImagePositionPatient.map(Number);
  const dist = instances.map((inst) => {
    const p = inst.ImagePositionPatient.map(Number);
    return (p[0] - p0[0]) * n[0] + (p[1] - p0[1]) * n[1] + (p[2] - p0[2]) * n[2];
  });
  return instances.map((_, i) => i).sort((a, b) => dist[b] - dist[a]);
}

/**
 * Builds the DICOM SEG dataset (dcmjs "naturalized" form).
 * @param slices [{instance, labels}] - per CT slice: its DICOM header
 *   (naturalized, as OHIF's 'instance' metadata) and the labelmap pixels of
 *   that slice (Uint8Array rows*columns, voxel value = segment index).
 * @param segments [{index, name, color: [r,g,b], algorithmName}] - the
 *   classes; algorithmName null for hand-drawn classes.
 * @param options {SeriesDescription, ContentCreatorName, SoftwareVersions}
 * @returns {dataset, segments: number of segments written}
 */
export function buildDicomSeg(slices, segments, options = {}) {
  if (!slices.length) {
    throw new Error('no slices');
  }
  const { Rows, Columns } = slices[0].instance;
  const order = dcmjsFrameOrder(slices.map((s) => s.instance));
  const sorted = order.map((i) => slices[i]);
  const byIndex = new Map(segments.map((s) => [s.index, s]));

  // Which classes are on which slice (only classes we know).
  const labelmaps2D = [];
  const present = new Set();
  sorted.forEach(({ labels }, i) => {
    const seen = new Uint8Array(256);
    for (let k = 0; k < labels.length; k++) {
      seen[labels[k]] = 1;
    }
    const onSlice = [];
    for (let v = 1; v < 256; v++) {
      if (seen[v] && byIndex.has(v)) {
        onSlice.push(v);
        present.add(v);
      }
    }
    if (onSlice.length) {
      labelmaps2D[i] = { segmentsOnLabelmap: onSlice, pixelData: labels, rows: Rows, columns: Columns };
    }
  });
  if (!present.size) {
    throw new Error('the segmentation is empty');
  }

  const metadata = [];
  const extra = {};
  for (const index of [...present].sort((a, b) => a - b)) {
    const s = byIndex.get(index);
    const [category, type, modifier] = SEGMENT_CODES[s.name] || [TISSUE, TISSUE];
    metadata[index] = {
      SegmentLabel: s.name.slice(0, 64),
      SegmentAlgorithmType: s.algorithmName ? 'SEMIAUTOMATIC' : 'MANUAL',
      SegmentAlgorithmName: s.algorithmName || undefined,
      RecommendedDisplayCIELabValue: dcmjs.data.Colors.rgb2DICOMLAB(s.color.slice(0, 3).map((v) => v / 255)).map(
        (v) => Math.round(v)
      ),
      SegmentedPropertyCategoryCodeSequence: category,
      SegmentedPropertyTypeCodeSequence: type,
    };
    extra[metadata[index].SegmentLabel] = { modifier, name: s.name };
  }
  const labelmap3D = { segmentsOnLabelmap: [...present], metadata, labelmaps2D };

  // dcmjs reads each slice's header through the 'instance' metadata; the
  // pixel data it would copy is replaced by a 1-pixel stand-in.
  const stand_in = new Uint16Array(1);
  const images = sorted.map((_, i) => ({
    imageId: `ild-seg-export:${i}`,
    rows: Rows,
    columns: Columns,
    voxelManager: { getScalarData: () => stand_in },
  }));
  const metaData = { get: (type, imageId) => (type === 'instance' ? sorted[Number(imageId.split(':')[1])].instance : undefined) };

  const seg = generateSegmentation(images, labelmap3D, metaData, {
    SeriesDescription: options.SeriesDescription || 'ILD segmentation',
    SeriesNumber: options.SeriesNumber || '300',
    Manufacturer: 'ILD-SemiSegTool',
    ManufacturerModelName: 'ILD-SemiSegTool',
    SoftwareVersions: options.SoftwareVersions || '1',
  });
  const ds = seg.dataset;

  // What dcmjs leaves out: laterality modifiers and the full class name.
  const sequence = Array.isArray(ds.SegmentSequence) ? ds.SegmentSequence : [ds.SegmentSequence];
  sequence.forEach((item) => {
    const e = extra[item.SegmentLabel];
    if (e?.modifier) {
      item.SegmentedPropertyTypeModifierCodeSequence = [e.modifier];
    }
    if (e) {
      item.SegmentDescription = e.name.slice(0, 64);
    }
  });
  ds.ContentLabel = 'ILD_SEGMENTATION';
  ds.ContentDescription = 'Lung / ILD segmentation';
  ds.ContentCreatorName = options.ContentCreatorName || '';
  return { dataset: ds, segments: sequence.length };
}

// Part 10 file bytes of a dataset from buildDicomSeg.
export function dicomSegBlob(dataset) {
  return dcmjs.data.datasetToBlob(dataset);
}
