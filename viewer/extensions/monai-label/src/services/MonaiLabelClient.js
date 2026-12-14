/*
Copyright (c) MONAI Consortium
Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at
    http://www.apache.org/licenses/LICENSE-2.0
Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

import axios from 'axios';

export default class MonaiLabelClient {
  // run_ids this page started - so runs found on the server after a reload
  // (runs()) can be told apart from this page's own.
  static ownRuns = new Set();

  constructor(server_url) {
    this.server_url = new URL(server_url);
  }

  async info() {
    let url = new URL('info/', this.server_url);
    return await MonaiLabelClient.api_get(url.toString());
  }

  // onStatus (optional) is called with {state: 'queued', ahead: N} or
  // {state: 'running'} while the request is pending: the backend runs one AI
  // job at a time (backend/lib/run_queue.py), so a run may wait for others.
  // signal (optional, an AbortController's): aborting it drops the request
  // and asks the server to stop the run too (POST /run-cancel/<run_id>; the
  // server only lets the run's own user stop it). The call then resolves with
  // the aborted request's error - check signal.aborted.
  async infer(model, image, params, result_extension = '.nrrd', output = 'image', onStatus = null, signal = null) {
    if (!onStatus && !signal) {
      return this._infer(model, image, params, result_extension, output);
    }
    params.run_id = Math.random().toString(36).slice(2) + Date.now().toString(36);
    MonaiLabelClient.ownRuns.add(params.run_id);
    const onAbort = () => {
      this.cancel_run(params.run_id).catch(e => console.warn('Could not stop the run on the server', e));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    if (!onStatus) {
      try {
        return await this._infer(model, image, params, result_extension, output, signal);
      } finally {
        signal?.removeEventListener('abort', onAbort);
      }
    }
    const statusUrl = new URL('run-status/' + params.run_id, this.server_url).toString();
    let done = false;
    let last = '';
    const poll = async () => {
      if (done) return;
      try {
        const r = await axios.get(statusUrl);
        const key = JSON.stringify(r.data);
        // `done` again: the run may have finished while this request was out.
        if (!done && !signal?.aborted && r.data.state !== 'unknown' && key !== last) {
          last = key;
          onStatus(r.data);
        }
      } catch (e) {
        // status is cosmetic - never let it break the run
      }
    };
    const timer = setInterval(poll, 1000);
    setTimeout(poll, 300);
    try {
      return await this._infer(model, image, params, result_extension, output, signal);
    } finally {
      done = true;
      clearInterval(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  // This user's queued/running AI runs on the server (backend run_queue.runs_of):
  // [{run_id, model, state, ahead?, progress?, started, stopping}].
  async runs() {
    const r = await axios.get(new URL('runs', this.server_url).toString());
    return Array.isArray(r.data) ? r.data : [];
  }

  // Stops one of this user's runs (the server refuses other users' runs).
  cancel_run(run_id) {
    return axios.post(new URL('run-cancel/' + run_id, this.server_url).toString());
  }

  async _infer(model, image, params, result_extension, output, signal = null) {
    console.log('Running Infer for: ', { model, image, params, result_extension, output });

    let url = new URL('infer/' + encodeURIComponent(model), this.server_url);
    url.searchParams.append('image', image);
    url.searchParams.append('output', output);
    url = url.toString();

    if (result_extension) {
      params.result_extension = result_extension;
      params.result_dtype = 'uint8';
      params.result_compress = false;
      // Sent back run-length encoded (backend MyApp.infer) - far less work for
      // the browser than a gzip NRRD; updateView still reads either.
      params.result_format = 'rle';
    }

    // return the indexes as defined in the config file
    params.restore_label_idx = false;

    return await MonaiLabelClient.api_post(
      url,
      params,
      null,
      true,
      'arraybuffer',
      signal
    );
  }

  async save_label(image, label, params, tag = 'final', fileName = 'label.nrrd') {
    let url = new URL('datastore/label', this.server_url);
    url.searchParams.append('image', image);
    url.searchParams.append('tag', tag);
    url = url.toString();

    // Filename's extension is what the backend persists the label under
    // (datastore/local.py's save_label keeps the uploaded filename's
    // extension) - 'label.nrrd' so it's stored as a real NRRD file the
    // backend's own training/active-learning pipeline can read, not an
    // opaque '.bin' blob.
    const data = MonaiLabelClient.constructFormDataFromArray(
      params,
      label,
      'label',
      fileName
    );

    return await MonaiLabelClient.api_put_data(url, data, 'json');
  }

  // The backend's label datastore keys a saved label by the image's own id
  // (label_id == image_id always - see datastore/local.py's save_label), so
  // fetching it back means asking for "the label of this image", not a
  // separately-tracked label id. Returns the raw NRRD bytes (arraybuffer),
  // same shape as infer()'s response, so it can go through the same
  // SegmentationReader.parseNrrdData() path. A 404 (nothing saved for this
  // image/tag yet) comes back as a normal non-200 response, not a thrown
  // error - callers should treat that as "no saved label", not a failure.
  async get_label(image, tag = 'final') {
    let url = new URL('datastore/label', this.server_url);
    url.searchParams.append('label', image);
    url.searchParams.append('tag', tag);
    url = url.toString();

    return await MonaiLabelClient.api_get_data(url, 'arraybuffer');
  }

  // label_id == image_id (see save_label's comment above), so deleting a
  // saved segmentation means asking the backend to remove "the label of
  // this image" for the given tag - which, for a DICOMWeb-backed
  // datastore, also deletes the actual DICOM SEG series it uploaded to
  // the PACS (not just a local cache entry).
  async remove_label(image, tag = 'final') {
    let url = new URL('datastore/label', this.server_url);
    url.searchParams.append('id', image);
    url.searchParams.append('tag', tag);
    url = url.toString();

    return await MonaiLabelClient.api_delete(url);
  }

  // Lists every saved label (tag) for this image with its info dict
  // ({model, classes, ts, ...} - whatever save_label's params contained),
  // for the "Load Segmentation" picker. Manual saves use a distinct
  // 'save-<timestamp>' tag per save (see MonaiLabelPanel.onSaveSegmentation)
  // rather than always overwriting a single 'final' tag, so there can be
  // many to choose from.
  async list_labels(image) {
    let url = new URL('datastore/label/list', this.server_url);
    url.searchParams.append('image', image);
    url = url.toString();

    return await MonaiLabelClient.api_get_data(url, 'json');
  }

  // The saved .nrrd file itself, as an ArrayBuffer (response.data).
  // A saved segmentation run-length encoded, for loading into the viewer
  // (backend lib/user_context.py): response.data is the ArrayBuffer and the
  // X-Label-Meta header carries {sizes, keys} (classes, model, ...).
  async download_label_rle(image, tag) {
    let url = new URL('datastore/label/rle', this.server_url);
    url.searchParams.append('label', image);
    url.searchParams.append('tag', tag);
    return await MonaiLabelClient.api_get_data(url.toString(), 'arraybuffer');
  }

  // Several saves layered into one on the server (later tags on top), same
  // shape as download_label_rle.
  // `top` (optional): the tag to draw on top; otherwise largest underneath.
  async download_label_merged(image, tags, top = null) {
    let url = new URL('datastore/label/merge-rle', this.server_url);
    url.searchParams.append('label', image);
    url.searchParams.append('tags', tags.join(','));
    if (top) {
      url.searchParams.append('top', top);
    }
    return await MonaiLabelClient.api_get_data(url.toString(), 'arraybuffer');
  }

  // Splits an airway mask into trachea (1) and bronchi (2) on the server
  // (backend lib/airway_split.py). `body`: the mask run-length encoded
  // (utils/labelmapRle.js); `geometry`: {sizes, spacing, direction}.
  // response.data is the result in the same form; the X-Split-Meta header
  // has voxel counts and the trachea length. Errors come back as the axios
  // error (its response.data an ArrayBuffer with {detail}).
  async split_airways(body, geometry) {
    const url = new URL('airways/split', this.server_url).toString();
    try {
      return await axios.post(url, body, {
        responseType: 'arraybuffer',
        headers: { 'Content-Type': 'application/octet-stream', 'X-Geometry': JSON.stringify(geometry) },
      });
    } catch (error) {
      return error;
    }
  }

  // Fissure analysis on the server (backend lib/fissure_analysis.py): `body`
  // is the lobe mask run-length encoded (1 = LUL, 2 = LLL, 3 = RUL, 4 = RML,
  // 5 = RLL), `geometry` {sizes, spacing, direction, origin}; `image` the
  // scan, whose CT the server reads. response.data: the visible fissures
  // (1..3) in the same form; X-Fissure-Meta header: per-fissure results.
  async analyse_fissures(image, body, geometry) {
    const url = new URL('fissures/analyse', this.server_url);
    url.searchParams.append('image', image);
    try {
      return await axios.post(url.toString(), body, {
        responseType: 'arraybuffer',
        headers: { 'Content-Type': 'application/octet-stream', 'X-Geometry': JSON.stringify(geometry) },
      });
    } catch (error) {
      return error;
    }
  }

  // Lung density numbers on the server (backend lib/lung_density.py): `body`
  // is the lung mask run-length encoded (1 = lung, 2..6 = LUL, LLL, RUL, RML,
  // RLL, 7 = trachea, 8 = unsplit airway), `geometry` {sizes, spacing,
  // direction, origin}; `image` the scan, whose CT the server reads.
  // response.data: the results as JSON.
  async analyse_density(image, body, geometry) {
    const url = new URL('density/analyse', this.server_url);
    url.searchParams.append('image', image);
    try {
      return await axios.post(url.toString(), body, {
        headers: { 'Content-Type': 'application/octet-stream', 'X-Geometry': JSON.stringify(geometry) },
      });
    } catch (error) {
      return error;
    }
  }

  // The ILD report of a scan, built on the server from the user's newest
  // lung / ILD / lobe (and airway) saves (backend lib/ild_report).
  // format 'pdf' | 'csv'. response.data is a Blob; the X-Report-Summary
  // header holds the impression as JSON. redPct: values at or above it are red
  // in the PDF (default 5). A 422 means a save is missing - its
  // Blob body is JSON {detail}.
  async ild_report(image, format, peripheralMm, redPct) {
    const url = new URL('report', this.server_url);
    url.searchParams.append('image', image);
    url.searchParams.append('format', format);
    if (peripheralMm) {
      url.searchParams.append('peripheral_mm', peripheralMm);
    }
    if (redPct) {
      url.searchParams.append('red_pct', redPct);
    }
    try {
      return await axios.get(url.toString(), { responseType: 'blob', timeout: 10 * 60 * 1000 });
    } catch (error) {
      return error;
    }
  }

  async download_label(image, tag) {
    let url = new URL('datastore/label', this.server_url);
    url.searchParams.append('label', image);
    url.searchParams.append('tag', tag);
    return await MonaiLabelClient.api_get_data(url.toString(), 'arraybuffer');
  }

  // Combines the latest saved lung + ILD-class segmentations for this
  // image into 12-region (side x zone x depth) volumetric statistics -
  // see backend/lib/regional_stats.py. A 422 response means one of the
  // two required saves (nnunet_lung, nnunet_ild/sam2_ild) doesn't exist
  // yet for this image; that's a normal response to check for, not a
  // thrown error.
  async regional_stats(image, peripheralDistanceMm) {
    let url = new URL('datastore/label/regional_stats', this.server_url);
    url.searchParams.append('image', image);
    if (peripheralDistanceMm) {
      url.searchParams.append('peripheral_distance_mm', peripheralDistanceMm);
    }
    url = url.toString();

    return await MonaiLabelClient.api_get_data(url, 'json');
  }

  static constructFormDataFromArray(params, data, name, fileName) {
    let formData = new FormData();
    formData.append('params', JSON.stringify(params));
    formData.append(name, data, fileName);
    return formData;
  }

  static constructFormData(params, files) {
    let formData = new FormData();
    formData.append('params', JSON.stringify(params));

    if (files) {
      if (!Array.isArray(files)) {
        files = [files];
      }
      for (let i = 0; i < files.length; i++) {
        formData.append(files[i].name, files[i].data, files[i].fileName);
      }
    }
    return formData;
  }

  static constructFormOrJsonData(params, files) {
    return files ? MonaiLabelClient.constructFormData(params, files) : params;
  }

  static api_get(url) {
    console.debug('GET:: ' + url);
    return axios
      .get(url)
      .then(function (response) {
        console.debug(response);
        return response;
      })
      .catch(function (error) {
        return error;
      });
  }

  static api_get_data(url, responseType = 'json') {
    console.debug('GET:: ' + url);
    return axios
      .get(url, { responseType })
      .then(function (response) {
        console.debug(response);
        return response;
      })
      .catch(function (error) {
        return error;
      });
  }

  static api_delete(url) {
    console.debug('DELETE:: ' + url);
    return axios
      .delete(url)
      .then(function (response) {
        console.debug(response);
        return response;
      })
      .catch(function (error) {
        return error;
      });
  }

  static api_post(
    url,
    params,
    files,
    form = true,
    responseType = 'arraybuffer',
    signal = null
  ) {
    const data = form
      ? MonaiLabelClient.constructFormData(params, files)
      : MonaiLabelClient.constructFormOrJsonData(params, files);
    return MonaiLabelClient.api_post_data(url, data, responseType, signal);
  }

  // axios 0.21 has no `signal` option (0.22+): bridge an AbortController's
  // signal to its older CancelToken, which drops the request on abort.
  static cancelTokenFor(signal) {
    const source = axios.CancelToken.source();
    if (signal.aborted) {
      source.cancel('Stopped');
    } else {
      signal.addEventListener('abort', () => source.cancel('Stopped'), { once: true });
    }
    return source.token;
  }

  static api_post_data(url, data, responseType, signal = null) {
    console.debug('POST:: ' + url);
    return axios
      .post(url, data, {
        responseType: responseType,
        ...(signal ? { cancelToken: MonaiLabelClient.cancelTokenFor(signal) } : {}),
        headers: {
          accept: ['application/json', 'multipart/form-data'],
        },
      })
      .then(function (response) {
        console.debug(response);
        return response;
      })
      .catch(function (error) {
        return error;
      });
  }

  static api_put(url, params, files, form = false, responseType = 'json') {
    const data = form
      ? MonaiLabelClient.constructFormData(params, files)
      : MonaiLabelClient.constructFormOrJsonData(params, files);
    return MonaiLabelClient.api_put_data(url, data, responseType);
  }

  static api_put_data(url, data, responseType = 'json') {
    console.debug('PUT:: ' + url);
    return axios
      .put(url, data, {
        responseType: responseType,
        headers: {
          accept: ['application/json', 'multipart/form-data'],
        },
      })
      .then(function (response) {
        console.debug(response);
        return response;
      })
      .catch(function (error) {
        return error;
      });
  }
}
