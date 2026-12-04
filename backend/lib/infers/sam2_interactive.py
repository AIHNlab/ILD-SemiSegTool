import logging
import tempfile
import threading

import numpy as np
from PIL import Image as PILImage

from monailabel.interfaces.tasks.infer_v2 import InferType
from monailabel.tasks.infer.basic_infer import BasicInferTask
from lib.infers.prompt_utils import normalize_ct, bbox_mask, polygon_mask, point_outline, exclude_region_mask, lung_envelope

logger = logging.getLogger(__name__)

SAM2_SIZE = 512
SAM2_CFG = "configs/sam2.1_hiera_t512.yaml"

# MedSAM2 is trained (NormalizeAPI in its training configs) and run
# (medsam2_infer_3D_CT.py) on ImageNet-normalized frames - the predictor
# doesn't apply this itself, so feeding raw [0, 1] frames is off-distribution.
IMG_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)[:, None, None]
IMG_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)[:, None, None]

# Slices to track forward/backward from the prompted slice. Left unbounded,
# propagate_in_video tracks across the whole volume by default, which lets
# the tracker drift onto unrelated small blobs far from where the user drew
# (and wastes time processing hundreds of irrelevant slices). 60 covers most
# real lesion extents while still bounding runaway drift across the volume -
# raise further if findings still get cut off at the window edge.
MAX_FRAMES_TO_TRACK = 60  # brush edits (_propagate_multi)

# Point/box/freehand prompts are tracked until the object ends: tracking in a
# direction stops after TRACK_STOP_EMPTY slices in a row with nothing found,
# and at the latest MAX_TRACK_MM from the drawn slice - in mm, so a prompt
# reaches as far on a sagittal/coronal view (0.7 mm slices) as on an axial
# one (often 1.25 mm).
MAX_TRACK_MM = 150.0
TRACK_STOP_EMPTY = 3
# A slice whose result is under this fraction of the largest one so far
# counts as empty (a last sliver at the structure's edge).
TRACK_EMPTY_FRACTION = 0.02
# ...and when it passes a narrowing into a different structure: the area per
# slice fell below TRACK_VALLEY of its peak and then grew again to
# TRACK_REGROW times that low point (e.g. from one lung through the
# mediastinum, where the lungs touch, into the other lung). Tracking stops
# and the slices after the narrowest one are dropped.
TRACK_VALLEY = 0.5
TRACK_REGROW = 2.0
TRACK_REGROW_MIN_PIXELS = 200

# The drawn region (box, freehand outline, or a point prompt's outline) keeps
# the result in place: exact on the drawn slice, and on the other slices it
# may widen by CLIP_GROW_PER_MM mm per mm away from it, at most
# CLIP_GROW_MAX_MM - so the result can follow the structure's changing shape
# without spreading across the chest.
CLIP_GROW_PER_MM = 0.5
CLIP_GROW_MAX_MM = 30.0

# Result value for "keep what is there" (the viewer's merge, MonaiLabelPanel
# updateView). A point/box/freehand run only clears the class inside the
# drawn region on the drawn slice (the user's explicit correction); on every
# other slice it only adds - anything it didn't find there is kept, so a run
# reaching far through the lung can't wipe out earlier annotation of the class.
NOT_EXAMINED = 255


def _resize_to_rgb(imgs: np.ndarray, size: int = SAM2_SIZE) -> np.ndarray:
    """(D, H, W) uint8 -> (D, 3, size, size) float32, ImageNet-normalized."""
    d = imgs.shape[0]
    out = np.zeros((d, 3, size, size), dtype=np.float32)
    for z in range(d):
        img = PILImage.fromarray(imgs[z]).resize((size, size), PILImage.BILINEAR)
        arr = np.array(img, dtype=np.float32) / 255.0
        out[z] = (np.stack([arr, arr, arr], axis=0) - IMG_MEAN) / IMG_STD
    return out


def _collect_masks(out_mask_logits, h: int, w: int) -> np.ndarray:
    combined = np.zeros((h, w), dtype=np.uint8)
    for obj_mask in out_mask_logits:
        mask = (obj_mask > 0).cpu().numpy().squeeze()
        if mask.ndim == 0:
            continue
        m = PILImage.fromarray(mask.astype(np.uint8) * 255).resize((w, h), PILImage.NEAREST)
        combined = np.maximum(combined, (np.array(m) > 127).astype(np.uint8))
    return combined


def _scale_xy(x: float, y: float, w: int, h: int) -> tuple:
    return x * SAM2_SIZE / w, y * SAM2_SIZE / h


MAX_PROMPT_POINTS = 40

# The plane a prompt was drawn in, as the (frame, row, column) order of the
# volume's (z, y, x) axes: axial frames are z slices, coronal y, sagittal x.
# A prompt drawn on a coronal/sagittal view arrives in that plane's own
# [column, row, frame] coordinates ("axis" in the request); the volume is
# turned so that plane's slices are SAM2's frames, and the result turned back.
PLANE_ORDERS = {0: (0, 1, 2), 1: (1, 0, 2), 2: (2, 0, 1)}
PLANE_NAMES = ("axial", "coronal", "sagittal")


def _apply_exclude_shapes(masks: np.ndarray, exclude_shapes) -> None:
    """Carves the exclude shapes out of masks ((z, y, x), in place). Each
    shape is in the [column, row] coordinates of the plane it was drawn in
    (its "axis", axial if missing) and removes that region on every slice of
    that plane."""
    by_axis = {}
    for shape in exclude_shapes:
        by_axis.setdefault(int(shape.get("axis", 0)), []).append(shape)
    for axis, shapes in by_axis.items():
        view = masks.transpose(PLANE_ORDERS[axis])  # a view: writes go to masks
        _, h, w = view.shape
        view *= exclude_region_mask(w, h, shapes)[None, :, :]

# Padding around a brush-drawn mask's own bounding box before clipping the
# propagated result to it - the mask is already pixel-exact (unlike a point
# click), so this only needs to be big enough to let SAM2 refine/shift
# slightly slice to slice, not to grow an outline the way POINT_PATCH_MARGIN
# does in prompt_utils.py.
BRUSH_PATCH_MARGIN = 24


def _polygon_interior_points(vertices, w: int, h: int, max_points: int = MAX_PROMPT_POINTS) -> np.ndarray:
    """Freehand ROI vertices (index-space, on one slice) -> point prompts sampled
    from inside the drawn polygon, fed to add_new_points_or_box (not a mask prompt
    via add_new_mask - point prompts are what this model was validated against)."""
    from PIL import ImageDraw

    scaled = [_scale_xy(x, y, w, h) for x, y in vertices]
    mask_img = PILImage.new("L", (SAM2_SIZE, SAM2_SIZE), 0)
    ImageDraw.Draw(mask_img).polygon(scaled, outline=1, fill=1)
    ys, xs = np.where(np.array(mask_img) > 0)
    pts = np.stack([xs, ys], axis=1).astype(np.float32)
    if len(pts) > max_points:
        idx = np.random.choice(len(pts), max_points, replace=False)
        pts = pts[idx]
    return pts


class SAM2InteractiveInferTask(BasicInferTask):
    """
    Interactive 3D segmentation using a fine-tuned SAM2 model.

    Accepts one of three prompt types drawn by the user in OHIF on a single
    "key" slice, then propagates the resulting mask forward and backward
    through the volume:
      - foreground/background click points
      - a rectangle ROI (start/end corners, same shape nnU-Net's ROI crop uses)
      - a freehand polygon (sampled into interior point prompts)

    SAM2 only ever produces one binary object mask per run - it has no notion
    of which of the 8 ILD patterns that region is, so the request's "label"
    field picks which one this run's mask gets written as (defaults to
    "healthy" if omitted). For multi-class output that classifies the
    prompted region into all 8 patterns at once, see NNUNet instead
    (lib/infers/nnunet.py) - the Semi-Segmentation panel lets the user pick
    either model directly.
    """

    def __init__(self, checkpoint_path: str, labels, label_colors=None, description: str = ""):
        super().__init__(
            path=checkpoint_path,
            network=None,
            type=InferType.DEEPGROW,
            labels=labels,
            dimension=3,
            description=description or "SAM2 interactive segmentation",
        )
        self._checkpoint_path = checkpoint_path
        self._label_colors = label_colors or {}
        self._predictor = None
        self._lock = threading.Lock()

    def is_valid(self) -> bool:
        return True

    def pre_transforms(self, data=None):
        return []

    def post_transforms(self, data=None):
        return []

    def _get_predictor(self, device: str):
        if self._predictor is None:
            with self._lock:
                if self._predictor is None:
                    import torch

                    import sam2  # noqa: F401  (triggers Hydra config-module registration)
                    from sam2.build_sam import build_sam2_video_predictor_npz

                    logger.info(f"Loading SAM2 checkpoint: {self._checkpoint_path}")
                    self._predictor = build_sam2_video_predictor_npz(
                        SAM2_CFG,
                        self._checkpoint_path,
                        device=torch.device(device),
                    )
        return self._predictor

    def _envelope(self, image_path, volume, spacing_zyx):
        """lung_envelope of the image, remembered for the last few images
        (runs on the same scan don't redo it)."""
        cache = self.__dict__.setdefault("_envelopes", {})
        if image_path not in cache:
            if len(cache) >= 3:
                cache.pop(next(iter(cache)))
            cache[image_path] = lung_envelope(volume, spacing_zyx)
        return cache[image_path]

    def _propagate(self, predictor, imgs_tensor, key_slice, add_prompt, d, h, w, region, frame_mm, pixel_mm, inside=None):
        """Tracks a point/box/freehand prompt forward and backward from
        key_slice until the object ends (see MAX_TRACK_MM, TRACK_STOP_EMPTY),
        keeping it within `region` (2D, the drawn region) widened with the
        distance from key_slice (CLIP_GROW_*) and inside `inside` (the lungs,
        (D, H, W) bool, or None). frame_mm: slice spacing along
        the tracking direction; pixel_mm: (row, column) spacing. Returns
        (masks, decided): decided marks where a 0 in masks means "not this
        class" - the drawn region on the drawn slice (see NOT_EXAMINED)."""
        from scipy import ndimage

        pred_masks = np.zeros((d, h, w), dtype=np.uint8)
        tracked = np.zeros((d, h, w), dtype=bool)
        # mm from each pixel to the drawn region (0 inside it)
        dist = ndimage.distance_transform_edt(region == 0, sampling=pixel_mm) if region.any() else None
        max_frames = max(1, int(np.ceil(MAX_TRACK_MM / frame_mm)))

        for reverse in (False, True):
            state = predictor.init_state(imgs_tensor, video_height=SAM2_SIZE, video_width=SAM2_SIZE)
            add_prompt(predictor, state, key_slice)
            empty = 0
            peak = 0
            low = None  # (area, frame) of the narrowest slice after the peak
            after_low = []  # frames tracked after it
            for fi, _, logits in predictor.propagate_in_video(
                state,
                start_frame_idx=key_slice,
                max_frame_num_to_track=max_frames,
                reverse=reverse,
            ):
                mask = _collect_masks(logits, h, w)
                if dist is None:
                    allowed = np.ones((h, w), dtype=bool)
                else:
                    grow = min(abs(fi - key_slice) * frame_mm * CLIP_GROW_PER_MM, CLIP_GROW_MAX_MM)
                    allowed = dist <= grow
                mask *= allowed
                if inside is not None:
                    mask *= inside[fi]
                pred_masks[fi] = mask
                tracked[fi] |= allowed
                if fi == key_slice:
                    continue
                area = int(mask.sum())
                empty = 0 if area > TRACK_EMPTY_FRACTION * peak else empty + 1
                if empty >= TRACK_STOP_EMPTY:
                    break
                if area >= peak:
                    peak, low, after_low = area, None, []
                elif low is None or area < low[0]:
                    low, after_low = (area, fi), []
                else:
                    after_low.append(fi)
                    if (
                        low[0] < TRACK_VALLEY * peak
                        and area >= TRACK_REGROW * low[0]
                        and area - low[0] >= TRACK_REGROW_MIN_PIXELS
                    ):
                        # Into a different structure: undecided past the narrowing.
                        logger.info("SAM2 tracking stopped at a narrowing on slice %d", low[1])
                        pred_masks[after_low] = 0
                        tracked[after_low] = False
                        break
            predictor.reset_state(state)

        reached = np.nonzero(tracked.any(axis=(1, 2)))[0]
        logger.info(
            "SAM2 tracked slices %d-%d (drawn on %d, %.1f mm slices)",
            reached.min(), reached.max(), key_slice, frame_mm,
        )
        decided = np.zeros((d, h, w), dtype=bool)
        decided[key_slice] = region > 0
        if inside is not None:
            decided[key_slice] &= inside[key_slice]
        return pred_masks, decided

    def _propagate_multi(self, predictor, imgs_tensor, frame_masks, d, h, w):
        """Same idea as _propagate, but for several already-known mask prompts at
        once (one brush stroke can touch many slices) - added to the SAME tracking
        pass instead of running one full propagate_in_video per slice. Frames in
        [lo, hi] all carry their own exact prompt mask already; only the two ends
        need the usual MAX_FRAMES_TO_TRACK of extra tracking beyond the touched
        range. frame_masks: list of (frame_idx, mask_2d) pairs."""
        pred_masks = np.zeros((d, h, w), dtype=np.uint8)
        lo = min(fi for fi, _ in frame_masks)
        hi = max(fi for fi, _ in frame_masks)
        max_frame_num_to_track = (hi - lo) + MAX_FRAMES_TO_TRACK

        for reverse in (False, True):
            state = predictor.init_state(imgs_tensor, video_height=SAM2_SIZE, video_width=SAM2_SIZE)
            for frame_idx, mask in frame_masks:
                predictor.add_new_mask(inference_state=state, frame_idx=frame_idx, obj_id=1, mask=mask)
            for fi, _, logits in predictor.propagate_in_video(
                state,
                start_frame_idx=hi if reverse else lo,
                max_frame_num_to_track=max_frame_num_to_track,
                reverse=reverse,
            ):
                pred_masks[fi] = _collect_masks(logits, h, w)
            predictor.reset_state(state)

        return pred_masks

    def _propagate_brush(self, predictor, img_np, brush_masks):
        """Propagates a brush edit through the volume in the plane it was painted
        in. The edit arrives as changed voxels grouped by axial slice
        ({roi_slice: z, brush_mask: [[x, y], ...]}); painted on a coronal or
        sagittal view, it is one row/column of many axial slices - useless as
        axial prompts. The plane is the axis with the fewest distinct
        coordinates (one value for a single stroke): the volume is turned so
        that axis runs over the frames, SAM2 tracks along it, and the result is
        turned back. Returns (D, H, W) uint8 masks."""
        import torch

        vox = np.array(
            [(int(e["roi_slice"]), int(round(y)), int(round(x))) for e in brush_masks for x, y in e["brush_mask"]],
            dtype=np.int64,
        )  # (n, 3) as z, y, x
        distinct = [len(np.unique(vox[:, i])) for i in range(3)]
        axis = int(np.argmin(distinct))  # 0 axial, 1 coronal, 2 sagittal; ties -> axial
        order = PLANE_ORDERS[axis]
        logger.info("SAM2 brush: %d voxels, propagating along %s", len(vox), ("axial", "coronal", "sagittal")[axis])

        frames = np.ascontiguousarray(img_np.transpose(order))
        fd, fh, fw = frames.shape
        pts = vox[:, order]  # (frame, row, col)
        frames_tensor = torch.from_numpy(_resize_to_rgb(normalize_ct(frames))).float()

        frame_masks = []
        for fi in np.unique(pts[:, 0]):
            sel = pts[pts[:, 0] == fi]
            mask_2d = np.zeros((fh, fw), dtype=np.uint8)
            ok = (sel[:, 1] >= 0) & (sel[:, 1] < fh) & (sel[:, 2] >= 0) & (sel[:, 2] < fw)
            mask_2d[sel[ok, 1], sel[ok, 2]] = 1
            scaled = np.array(PILImage.fromarray(mask_2d * 255).resize((SAM2_SIZE, SAM2_SIZE), PILImage.NEAREST)) > 127
            frame_masks.append((int(fi), scaled))

        masks = self._propagate_multi(predictor, frames_tensor, frame_masks, fd, fh, fw)
        # Already pixel-exact - clip to the stroke's bounding box (in its own
        # plane) plus a margin, so tracking can't drift far from it.
        clip = bbox_mask(
            fw,
            fh,
            pts[:, 2].min() - BRUSH_PATCH_MARGIN,
            pts[:, 1].min() - BRUSH_PATCH_MARGIN,
            pts[:, 2].max() + BRUSH_PATCH_MARGIN,
            pts[:, 1].max() + BRUSH_PATCH_MARGIN,
        )
        masks *= clip[None, :, :]
        return np.ascontiguousarray(masks.transpose(np.argsort(order)))

    def __call__(self, request, callbacks=None):
        import SimpleITK as sitk
        import torch

        image_path = request.get("image")
        # MONAI Label asks for "cuda" by default; fall back to CPU on machines without a GPU.
        device = request.get("device") or "cuda"
        if str(device).startswith("cuda") and not torch.cuda.is_available():
            device = "cpu"
        foreground = request.get("foreground", [])  # [[x, y, z], ...]
        background = request.get("background", [])  # [[x, y, z], ...]
        roi = request.get("roi")  # {"start": [xmin, ymin, z], "end": [xmax, ymax, z]}
        mask_polygon = request.get("mask_polygon")  # [[x, y], ...]
        # [{"roi_slice": int, "brush_mask": [[x, y], ...]}, ...] - one entry per
        # slice touched by a single brush stroke/session, all propagated together
        # (see _propagate_multi) rather than one request per slice.
        brush_masks = request.get("brush_masks")
        roi_slice = request.get("roi_slice")
        exclude_shapes = request.get("exclude_shapes")  # [{"type": "point"|"box"|"polygon", ...}, ...]
        label_value = self.labels.get(request.get("label"), 1)

        sitk_img = sitk.ReadImage(image_path)
        img_np = sitk.GetArrayFromImage(sitk_img).astype(np.float32)  # (D, H, W)
        # Point/box/freehand prompts: the plane they were drawn in (see
        # PLANE_ORDERS) - the volume is worked on turned to it, so below
        # (D, H, W) are that plane's (frames, rows, columns).
        axis = 0 if brush_masks else int(request.get("axis") or 0)
        if axis not in PLANE_ORDERS:
            raise ValueError(f"unknown plane axis {axis}")
        if axis:
            logger.info("SAM2 prompt drawn on a %s view", PLANE_NAMES[axis])
            img_np = np.ascontiguousarray(img_np.transpose(PLANE_ORDERS[axis]))
        d, h, w = img_np.shape
        # Voxel spacing of the (turned) volume: frames, rows, columns.
        sx, sy, sz = sitk_img.GetSpacing()
        frame_mm, row_mm, col_mm = (np.array([sz, sy, sx])[list(PLANE_ORDERS[axis])]).tolist()
        examined = None  # point/box/freehand: the voxels the run decided (see _propagate)
        # Point/box/freehand results stay inside the lungs: past the lung's
        # edge SAM2 otherwise follows slivers of chest wall.
        inside = None
        if not brush_masks:
            original = sitk.GetArrayFromImage(sitk_img)
            inside = self._envelope(image_path, original, (sz, sy, sx))
            if axis:
                inside = np.ascontiguousarray(inside.transpose(PLANE_ORDERS[axis]))

        predictor = self._get_predictor(device)
        pred_masks = np.zeros((d, h, w), dtype=np.uint8)
        # Axial frames for every prompt except the brush, which picks its own
        # plane (below).
        imgs_tensor = None if brush_masks else torch.from_numpy(_resize_to_rgb(normalize_ct(img_np))).float()

        with torch.inference_mode():
            if brush_masks:
                pred_masks = self._propagate_brush(predictor, img_np, brush_masks)
            elif mask_polygon:
                key_slice = int(roi_slice)
                pts = _polygon_interior_points(mask_polygon, w, h)
                lbs = np.ones(len(pts), dtype=np.int32)

                def add_prompt(predictor, state, frame_idx):
                    predictor.add_new_points_or_box(
                        inference_state=state, frame_idx=frame_idx, obj_id=1, points=pts, labels=lbs
                    )

                region = polygon_mask(mask_polygon, w, h)
                pred_masks, examined = self._propagate(
                    predictor, imgs_tensor, key_slice, add_prompt, d, h, w, region, frame_mm, (row_mm, col_mm), inside
                )

            elif roi:
                xmin, ymin, z = roi["start"]
                xmax, ymax, _ = roi["end"]
                key_slice = int(z)
                x0, y0 = _scale_xy(xmin, ymin, w, h)
                x1, y1 = _scale_xy(xmax, ymax, w, h)
                box_scaled = np.array([x0, y0, x1, y1], dtype=np.float32)

                def add_prompt(predictor, state, frame_idx):
                    predictor.add_new_points_or_box(
                        inference_state=state, frame_idx=frame_idx, obj_id=1, box=box_scaled
                    )

                region = bbox_mask(w, h, xmin, ymin, xmax, ymax)
                pred_masks, examined = self._propagate(
                    predictor, imgs_tensor, key_slice, add_prompt, d, h, w, region, frame_mm, (row_mm, col_mm), inside
                )

            elif foreground:
                # OHIF sends clicks as [x, y, z] where x=column, y=row, z=slice index
                fg = np.array(foreground)
                key_slice = int(fg[0, 2])
                pts = np.array([_scale_xy(c[0], c[1], w, h) for c in fg], dtype=np.float32)
                lbs = np.ones(len(pts), dtype=np.int32)

                if background:
                    bg = np.array(background)
                    bg_pts = np.array([_scale_xy(c[0], c[1], w, h) for c in bg], dtype=np.float32)
                    pts = np.vstack([pts, bg_pts])
                    lbs = np.concatenate([lbs, np.zeros(len(bg_pts), dtype=np.int32)])

                def add_prompt(predictor, state, frame_idx):
                    predictor.add_new_points_or_box(
                        inference_state=state, frame_idx=frame_idx, obj_id=1, points=pts, labels=lbs
                    )

                # Points don't draw a region at all, so SAM2's own point-prompt
                # mask has nothing explicit to be bounded by - same idea as
                # nnU-Net's point path (lib/infers/nnunet.py): grow a real,
                # edge-aware region from the clicks (random_walker) and take
                # its hull as the outline that keeps SAM2's mask in place.
                hull = point_outline(normalize_ct(img_np[key_slice]), fg[:, :2].tolist(), w, h)
                region = polygon_mask(hull.tolist(), w, h) if hull is not None else np.ones((h, w), dtype=np.uint8)
                pred_masks, examined = self._propagate(
                    predictor, imgs_tensor, key_slice, add_prompt, d, h, w, region, frame_mm, (row_mm, col_mm), inside
                )

            else:
                logger.warning(
                    "SAM2 inference called with no prompt (foreground/roi/mask_polygon/brush_masks)"
                )

        if axis:
            pred_masks = np.ascontiguousarray(pred_masks.transpose(np.argsort(PLANE_ORDERS[axis])))
            if examined is not None:
                examined = np.ascontiguousarray(examined.transpose(np.argsort(PLANE_ORDERS[axis])))

        if exclude_shapes:
            # background points already steer SAM2's own point-prompt mask
            # (add_new_points_or_box above, for the foreground path only -
            # SAM2 can't take negative points alongside a box/polygon
            # prompt), but that's a soft influence on the mask decoder, not
            # a hard guarantee. This carves the exclude region(s) out
            # unconditionally, for every prompt type, the same way nnU-Net's
            # exclude handling does - each in the plane it was drawn in.
            _apply_exclude_shapes(pred_masks, exclude_shapes)

        if label_value != 1:
            pred_masks = pred_masks * label_value
        if examined is not None:
            pred_masks[(pred_masks == 0) & ~examined] = NOT_EXAMINED

        ext = request.get("result_extension", ".nrrd")
        if not ext.startswith("."):
            ext = "." + ext
        output_file = tempfile.NamedTemporaryFile(suffix=ext, delete=False).name
        # keep uint8 - the OHIF client reads the NRRD payload as a Uint8Array unconditionally
        pred_sitk = sitk.GetImageFromArray(pred_masks)
        pred_sitk.CopyInformation(sitk_img)
        sitk.WriteImage(pred_sitk, output_file)

        return output_file, {
            "label_names": self.labels,
            "label_colors": self._label_colors,
        }
