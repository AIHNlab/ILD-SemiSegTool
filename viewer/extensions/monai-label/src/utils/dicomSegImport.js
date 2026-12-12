// DICOM SEG import into the panel's labelmap - the counterpart of
// dicomSegExport.js. Reads a Segmentation object (this app's own export, or
// one from another tool: OHIF, 3D Slicer, highdicom, TotalSegmentator ...)
// and gives back what MonaiLabelPanel.onImportSegmentationFile needs, so a
// SEG loads like any other saved segmentation: editable, undoable, measured.
//
// - Segments become the panel's classes by their label (exact, then ignoring
//   case / spaces / punctuation), else by their coded type when exactly one
//   class has that code (SEGMENT_CODES). The rest are reported as skipped.
// - Frames are placed by the CT slice they reference (SOP Instance UID), else
//   by their position along the slice normal - frame order doesn't matter.
// - BINARY (bit-packed) and FRACTIONAL (> 50 %) segmentations, uncompressed or
//   RLE Lossless. Where segments overlap, the higher segment number wins.

import dcmjs from 'dcmjs';
import { SEGMENT_CODES } from './dicomSegExport';

const SEG_SOP_CLASS = '1.2.840.10008.5.1.4.1.1.66.4';
const RLE_LOSSLESS = '1.2.840.10008.1.2.5';

const first = (x) => (Array.isArray(x) ? x[0] : x);
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const codeKey = (c) => (c ? `${c.CodingSchemeDesignator}:${c.CodeValue}` : '');

// Parses the SEG file. Throws with a readable message if it isn't one.
export function readDicomSeg(arrayBuffer) {
  const file = dcmjs.data.DicomMessage.readFile(arrayBuffer);
  const ds = dcmjs.data.DicomMetaDictionary.naturalizeDataset(file.dict);
  const meta = dcmjs.data.DicomMetaDictionary.naturalizeDataset(file.meta);
  if (ds.SOPClassUID !== SEG_SOP_CLASS) {
    throw new Error('not a DICOM Segmentation object');
  }
  const fractional = ds.SegmentationType === 'FRACTIONAL';
  if (!fractional && ds.BitsAllocated !== 1) {
    throw new Error(`unsupported BINARY segmentation with ${ds.BitsAllocated} bits per pixel`);
  }
  if (fractional && ds.BitsAllocated !== 8) {
    throw new Error(`unsupported FRACTIONAL segmentation with ${ds.BitsAllocated} bits per pixel`);
  }

  const segments = [].concat(ds.SegmentSequence || []).map((s) => ({
    number: Number(s.SegmentNumber),
    label: s.SegmentLabel || `Segment ${s.SegmentNumber}`,
    type: first(s.SegmentedPropertyTypeCodeSequence),
    modifier: first(first(s.SegmentedPropertyTypeCodeSequence)?.SegmentedPropertyTypeModifierCodeSequence ||
      s.SegmentedPropertyTypeModifierCodeSequence),
  }));

  const shared = first(ds.SharedFunctionalGroupsSequence) || {};
  const sharedSegment = first(shared.SegmentIdentificationSequence)?.ReferencedSegmentNumber;
  const frames = [].concat(ds.PerFrameFunctionalGroupsSequence || []).map((g) => {
    const source = first(first(g.DerivationImageSequence)?.SourceImageSequence);
    const position = first(g.PlanePositionSequence)?.ImagePositionPatient;
    return {
      segment: Number(first(g.SegmentIdentificationSequence)?.ReferencedSegmentNumber ?? sharedSegment),
      sopUID: source?.ReferencedSOPInstanceUID || null,
      position: position ? position.map(Number) : null,
    };
  });
  const nFrames = Number(ds.NumberOfFrames) || frames.length;
  if (!nFrames || frames.length !== nFrames) {
    throw new Error('the frames have no per-frame description (segment / slice)');
  }

  const transferSyntax = meta.TransferSyntaxUID;
  const pixelData = [].concat(ds.PixelData || []);
  if (!pixelData.length) {
    throw new Error('no pixel data');
  }
  return {
    rows: Number(ds.Rows),
    columns: Number(ds.Columns),
    fractional,
    maxFraction: Number(ds.MaximumFractionalValue) || 255,
    rle: transferSyntax === RLE_LOSSLESS,
    transferSyntax,
    pixelData,
    segments,
    frames,
    referencedSeriesUID: first(ds.ReferencedSeriesSequence)?.SeriesInstanceUID || null,
    seriesDescription: ds.SeriesDescription || '',
    contentCreator: ds.ContentCreatorName || '',
  };
}

// Which panel class each segment becomes: {number: className | null}.
export function matchSegmentsToClasses(segments, classNames) {
  const byNorm = new Map(classNames.map((n) => [norm(n), n]));
  const byCode = new Map();
  Object.entries(SEGMENT_CODES).forEach(([name, [, type, modifier]]) => {
    if (!classNames.includes(name)) {
      return;
    }
    const key = codeKey(type) + '|' + codeKey(modifier);
    byCode.set(key, byCode.has(key) ? null : name); // null = ambiguous
  });
  const out = {};
  for (const s of segments) {
    out[s.number] =
      (classNames.includes(s.label) && s.label) ||
      byNorm.get(norm(s.label)) ||
      byCode.get(codeKey(s.type) + '|' + codeKey(s.modifier)) ||
      null;
  }
  return out;
}

// DICOM RLE Lossless (PS3.5 G): 64-byte header with segment offsets, then
// PackBits. Segmentations have one segment per frame (8 or 1 bits stored).
function decodeRleFrame(buffer, expectedBytes) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const nSegments = view.getUint32(0, true);
  if (nSegments !== 1) {
    throw new Error(`RLE frame with ${nSegments} segments is not supported`);
  }
  const start = view.getUint32(4, true);
  const out = new Uint8Array(expectedBytes);
  let i = start;
  let o = 0;
  while (i < bytes.length && o < out.length) {
    const n = (bytes[i++] << 24) >> 24; // signed
    if (n >= 0) {
      const len = Math.min(n + 1, out.length - o);
      out.set(bytes.subarray(i, i + len), o);
      i += n + 1;
      o += len;
    } else if (n !== -128) {
      const len = Math.min(-n + 1, out.length - o);
      out.fill(bytes[i++], o, o + len);
      o += len;
    }
  }
  return out;
}

// Concatenates the uncompressed pixel data fragments into one byte array.
function concatBytes(parts) {
  if (parts.length === 1) {
    return new Uint8Array(parts[0]);
  }
  const total = parts.reduce((n, p) => n + p.byteLength, 0);
  const out = new Uint8Array(total);
  let o = 0;
  parts.forEach((p) => {
    out.set(new Uint8Array(p), o);
    o += p.byteLength;
  });
  return out;
}

// Where each frame goes in the volume: index of the slice, or -1.
// slices: [{sopUID, position: [x,y,z]}] in the volume's slice order.
export function frameSlices(seg, slices) {
  const bySop = new Map(slices.map((s, z) => [s.sopUID, z]));
  // Fallback by position along the slice normal (the volume's slices are
  // parallel and evenly spaced - nearest within half a spacing).
  const p0 = slices[0]?.position;
  const p1 = slices[1]?.position;
  let normal = null;
  let spacing = 0;
  if (p0 && p1) {
    const d = p1.map((v, k) => v - p0[k]);
    spacing = Math.hypot(...d);
    normal = spacing ? d.map((v) => v / spacing) : null;
  }
  return seg.frames.map((f) => {
    if (f.sopUID && bySop.has(f.sopUID)) {
      return bySop.get(f.sopUID);
    }
    if (normal && f.position) {
      const t = f.position.reduce((a, v, k) => a + (v - p0[k]) * normal[k], 0) / spacing;
      const z = Math.round(t);
      return z >= 0 && z < slices.length && Math.abs(t - z) < 0.5 ? z : -1;
    }
    return -1;
  });
}

// Builds the labelmap (Uint8Array, the volume's voxel order) with
// lut[segment number] as the value of each segment's voxels.
// Returns {data, placedFrames, unplacedFrames}.
export function decodeDicomSegToVolume(seg, slices, dims, lut) {
  const [W, H, D] = dims;
  if (seg.columns !== W || seg.rows !== H) {
    throw new Error(`its frames are ${seg.columns}x${seg.rows}, the open image is ${W}x${H} - open the series it was made from`);
  }
  const frameSize = W * H;
  const out = new Uint8Array(W * H * D);
  const zOf = frameSlices(seg, slices);
  const whole = seg.rle ? null : concatBytes(seg.pixelData);
  const frameBytes = seg.fractional ? frameSize : Math.ceil(frameSize / 8);
  let placed = 0;

  seg.frames.forEach((f, i) => {
    const z = zOf[i];
    const v = lut[f.segment] || 0;
    if (z < 0) {
      return;
    }
    placed++;
    if (!v) {
      return;
    }
    const base = z * frameSize;
    if (seg.fractional) {
      const px = seg.rle ? decodeRleFrame(seg.pixelData[i], frameBytes) : whole.subarray(i * frameSize, (i + 1) * frameSize);
      const cut = seg.maxFraction / 2;
      for (let p = 0; p < frameSize; p++) {
        if (px[p] > cut) {
          out[base + p] = v;
        }
      }
      return;
    }
    // BINARY: bits, least significant first. Uncompressed frames are packed
    // back to back (a frame needn't start on a byte); RLE frames each start
    // on their own byte.
    let bytes;
    let bit0 = 0;
    if (seg.rle) {
      bytes = decodeRleFrame(seg.pixelData[i], frameBytes);
    } else {
      const startBit = i * frameSize;
      bit0 = startBit & 7;
      bytes = whole.subarray(startBit >> 3, ((startBit + frameSize + 7) >> 3));
    }
    if (bit0 === 0) {
      for (let b = 0; b < bytes.length; b++) {
        const byte = bytes[b];
        if (!byte) {
          continue;
        }
        const p0 = b * 8;
        for (let k = 0; k < 8 && p0 + k < frameSize; k++) {
          if (byte & (1 << k)) {
            out[base + p0 + k] = v;
          }
        }
      }
    } else {
      for (let p = 0; p < frameSize; p++) {
        const bit = bit0 + p;
        if (bytes[bit >> 3] & (1 << (bit & 7))) {
          out[base + p] = v;
        }
      }
    }
  });
  return { data: out, placedFrames: placed, unplacedFrames: seg.frames.length - placed };
}
