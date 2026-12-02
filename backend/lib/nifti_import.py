"""NIfTI upload: a .nii / .nii.gz scan becomes a DICOM CT series in the
user's own Orthanc, so the viewer (which only reads DICOM) can open it.

The viewer's Upload sends the file to POST /nifti/import (lib/user_context.py);
convert() writes one DICOM file per slice, with the NIfTI's geometry (position,
orientation, spacing) and voxel values (stored as int16 with a rescale slope
when they don't fit), and store() posts them to orthanc-<user>.

Every upload is a new study: patient name/ID come from the file name (a NIfTI
has no patient data), the study date is the upload day.
"""

import datetime
import io
import os
import re
from concurrent.futures import ThreadPoolExecutor

import numpy as np

INT16_MIN, INT16_MAX = -32768, 32767


def _patient_id(file_name: str) -> str:
    stem = re.sub(r"\.nii(\.gz)?$", "", os.path.basename(file_name or ""), flags=re.I) or "nifti"
    return re.sub(r"[^A-Za-z0-9_.-]", "_", stem)[:64]


def _to_int16(volume: np.ndarray):
    """(int16 pixels, slope, intercept): stored * slope + intercept = original value."""
    lo, hi = float(volume.min()), float(volume.max())
    is_integer = np.issubdtype(volume.dtype, np.integer) or np.array_equal(volume, np.round(volume))
    if is_integer and lo >= INT16_MIN and hi <= INT16_MAX:
        return volume.astype(np.int16), 1.0, 0.0
    # Doesn't fit (floats with fractions, or a wider range): spread it over int16.
    slope = (hi - lo) / (INT16_MAX - INT16_MIN) or 1.0
    intercept = lo - INT16_MIN * slope
    return np.round((volume - intercept) / slope).clip(INT16_MIN, INT16_MAX).astype(np.int16), slope, intercept


def convert(path: str, file_name: str):
    """The NIfTI at `path` as a list of DICOM files (bytes), one per slice,
    plus {study_uid, series_uid, slices, patient_id}."""
    import SimpleITK as sitk
    from pydicom.dataset import Dataset, FileMetaDataset
    from pydicom.uid import CTImageStorage, ExplicitVRLittleEndian, PYDICOM_IMPLEMENTATION_UID, generate_uid

    try:
        image = sitk.ReadImage(path)
    except RuntimeError as e:
        raise ValueError(f"not a readable NIfTI file ({str(e).splitlines()[0][:200]})") from None
    if image.GetNumberOfComponentsPerPixel() != 1:
        raise ValueError("colour / vector images are not supported - a CT scan has one value per voxel")
    if image.GetDimension() == 4:
        size = image.GetSize()
        if size[3] != 1:
            raise ValueError(f"4D NIfTI ({size[3]} volumes) - only a single 3D scan can be uploaded")
        image = image[:, :, :, 0]
    if image.GetDimension() != 3:
        raise ValueError(f"{image.GetDimension()}D image - only a 3D scan can be uploaded")

    volume = sitk.GetArrayFromImage(image)  # [z, y, x]
    pixels, slope, intercept = _to_int16(volume)
    spacing = image.GetSpacing()
    d = image.GetDirection()  # row-major 3x3; its columns are the x, y, z axis directions (LPS)
    row_dir = [d[0], d[3], d[6]]
    col_dir = [d[1], d[4], d[7]]

    patient_id = _patient_id(file_name)
    now = datetime.datetime.now()
    study_uid, series_uid, frame_uid = generate_uid(), generate_uid(), generate_uid()
    files = []
    for k in range(pixels.shape[0]):
        meta = FileMetaDataset()
        meta.MediaStorageSOPClassUID = CTImageStorage
        meta.MediaStorageSOPInstanceUID = generate_uid()
        meta.TransferSyntaxUID = ExplicitVRLittleEndian
        meta.ImplementationClassUID = PYDICOM_IMPLEMENTATION_UID

        ds = Dataset()
        ds.file_meta = meta
        ds.SOPClassUID = CTImageStorage
        ds.SOPInstanceUID = meta.MediaStorageSOPInstanceUID
        ds.SpecificCharacterSet = "ISO_IR 192"
        ds.PatientName = patient_id
        ds.PatientID = patient_id
        ds.StudyInstanceUID = study_uid
        ds.SeriesInstanceUID = series_uid
        ds.FrameOfReferenceUID = frame_uid
        ds.StudyID = "1"
        ds.SeriesNumber = 1
        ds.InstanceNumber = k + 1
        ds.StudyDate = ds.SeriesDate = ds.ContentDate = now.strftime("%Y%m%d")
        ds.StudyTime = ds.SeriesTime = ds.ContentTime = now.strftime("%H%M%S")
        ds.AccessionNumber = ""
        ds.ReferringPhysicianName = ""
        ds.Modality = "CT"
        ds.Manufacturer = "ILD-SemiSeg NIfTI import"
        ds.StudyDescription = f"NIfTI upload: {os.path.basename(file_name or '')}"[:64]
        ds.SeriesDescription = os.path.basename(file_name or "")[:64]
        ds.ImageType = ["DERIVED", "SECONDARY", "AXIAL"]

        ds.ImagePositionPatient = [f"{v:.6f}" for v in image.TransformIndexToPhysicalPoint((0, 0, k))]
        ds.ImageOrientationPatient = [f"{v:.6f}" for v in row_dir + col_dir]
        ds.PixelSpacing = [f"{spacing[1]:.6f}", f"{spacing[0]:.6f}"]  # row spacing (y), column spacing (x)
        ds.SliceThickness = f"{spacing[2]:.6f}"
        ds.SpacingBetweenSlices = f"{spacing[2]:.6f}"

        ds.SamplesPerPixel = 1
        ds.PhotometricInterpretation = "MONOCHROME2"
        ds.Rows, ds.Columns = int(pixels.shape[1]), int(pixels.shape[2])
        ds.BitsAllocated = 16
        ds.BitsStored = 16
        ds.HighBit = 15
        ds.PixelRepresentation = 1
        ds.RescaleSlope = f"{slope:.10g}"
        ds.RescaleIntercept = f"{intercept:.10g}"
        ds.RescaleType = "HU"
        ds.WindowCenter = "-600"
        ds.WindowWidth = "1500"
        ds.PixelData = np.ascontiguousarray(pixels[k]).tobytes()

        buf = io.BytesIO()
        ds.save_as(buf, enforce_file_format=True)
        files.append(buf.getvalue())
    return files, {"study_uid": study_uid, "series_uid": series_uid, "slices": len(files), "patient_id": patient_id}


def store(files, orthanc_url: str):
    """Posts the DICOM files to Orthanc's REST API (orthanc_url: its base, e.g.
    http://orthanc-anna:8042)."""
    import requests

    session = requests.Session()

    def post(body):
        r = session.post(f"{orthanc_url}/instances", data=body, headers={"Content-Type": "application/dicom"}, timeout=120)
        r.raise_for_status()

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(post, files))
