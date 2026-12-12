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

import { GenericAnatomyColors, GenericNames } from './GenericAnatomyColors';

function getRandomInt(min, max) {
  min = Math.ceil(min);
  max = Math.floor(max);
  return Math.floor(Math.random() * (max - min) + min); //The maximum is exclusive and the minimum is inclusive
}

function randomRGB(toHex = false) {
  const o = Math.round,
    r = Math.random,
    s = 255;
  const x = o(r() * s);
  const y = o(r() * s);
  const z = o(r() * s);
  return toHex ? rgbToHex(x, y, z) : { r: x, g: y, b: z };
}

function randomName() {
  return GenericNames[getRandomInt(0, GenericNames.length)];
}

function componentToHex(c) {
  const hex = c.toString(16);
  return hex.length === 1 ? '0' + hex : hex;
}

function rgbToHex(r, g, b) {
  return '#' + componentToHex(r) + componentToHex(g) + componentToHex(b);
}

function hexToRgb(hex) {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return result
    ? {
        r: parseInt(result[1], 16),
        g: parseInt(result[2], 16),
        b: parseInt(result[3], 16),
      }
    : null;
}

function fixedRGBForLabel(str, toHex = false) {
  const r = generateIntForString(str);
  const x = (2 * r) % 256;
  const y = (3 * r) % 256;
  const z = (5 * r) % 256;
  return toHex ? rgbToHex(x, y, z) : { r: x, g: y, b: z };
}

function generateIntForString(str) {
  let hash = str.length * 4;
  for (let i = 0; i < str.length; ++i) {
    hash += str.charCodeAt(i);
  }
  return hash;
}

function getLabelColor(label, rgb = true, random = true) {
  const name = label.toLowerCase();
  for (const i of GenericAnatomyColors) {
    if (i.label === name) {
      return rgb ? hexToRgb(i.value) : i.value;
    }
  }
  if (random) {
    return fixedRGBForLabel(label, !rgb);
  }
  return null;
}

function hideNotification(nid, notification) {
  if (!nid) {
    window.snackbar.hideAll();
  } else {
    notification.hide(nid);
  }
}

// Returns an onStatus callback for MonaiLabelClient.infer(): rewrites the
// run's loading notification (nid) in place - "Queued..." while another AI
// run holds the GPU, then runningMessage plus its progress once this one
// starts ("preparing image" -> "45%" -> "finishing"; progress comes from the
// model's own progress bar - see backend/lib/run_queue.py).
// runningMessage may be a function, for text that changes between calls.
function runStatusUpdater(notification, nid, title, runningMessage) {
  return status => {
    let message;
    if (status.state === 'queued') {
      message = `Queued - waiting for ${status.ahead} other AI run${status.ahead === 1 ? '' : 's'} to finish...`;
    } else {
      const base = typeof runningMessage === 'function' ? runningMessage() : runningMessage;
      const p = status.progress;
      const pct = p && p.total ? Math.floor((p.done * 100) / p.total) : null;
      const step = pct === null ? 'preparing image' : pct >= 100 ? 'finishing' : `${pct}%`;
      message = `${base} ${step}`;
    }
    notification.show({ id: nid, title, message, type: 'loading' });
  };
}

// Turns a failed MonaiLabelClient call into a short, specific string - what
// the server actually said, or what actually threw - instead of a generic
// "Something failed" that gives no lead for debugging. MonaiLabelClient's
// api_get/api_post never reject (they catch the axios error and resolve
// with it instead - see MonaiLabelClient.js), so a non-200 "response" from
// one of those calls IS the raw axios error object, same shape as a real
// thrown exception (e) from anywhere else in a try/catch - this handles both.
function describeError(err) {
  if (!err) {
    return 'Unknown error';
  }
  if (err.response) {
    // A request that reached the server, which then responded with a
    // non-2xx status - surface whatever the server said (FastAPI's
    // standard error body is {"detail": ...}) alongside the raw status,
    // not just the status number alone.
    const { status, statusText, data } = err.response;
    let bodyText = '';
    try {
      bodyText =
        data instanceof ArrayBuffer
          ? new TextDecoder().decode(data)
          : typeof data === 'string'
            ? data
            : data
              ? JSON.stringify(data)
              : '';
    } catch (decodeError) {
      bodyText = '';
    }
    let detail = bodyText;
    try {
      const parsed = bodyText ? JSON.parse(bodyText) : null;
      if (parsed && parsed.detail) {
        detail =
          typeof parsed.detail === 'string'
            ? parsed.detail
            : JSON.stringify(parsed.detail);
      }
    } catch (parseError) {
      // Body wasn't JSON - bodyText (the raw decoded text) is still useful
      // as-is, keep it.
    }
    const prefix = `${status}${statusText ? ' ' + statusText : ''}`;
    // The gateway answers these itself, with no body, when the AI server is
    // down or restarting (or the connection to it dropped mid-run).
    if (!detail.trim() && [502, 503, 504].includes(status)) {
      return `${prefix}: the AI server could not be reached - it may be restarting. Try again in a minute.`;
    }
    return detail ? `${prefix}: ${detail.slice(0, 300)}` : prefix;
  }
  // No response at all - a network failure, timeout, or a plain JS
  // exception thrown locally (e.g. failing to parse a malformed response).
  if (err.message) {
    return err.code ? `${err.code}: ${err.message}` : err.message;
  }
  return typeof err === 'string' ? err : JSON.stringify(err);
}

export class CookieUtils {
  static setCookie(name, value, exp_y, exp_m, exp_d, path, domain, secure) {
    let cookie_string = name + '=' + escape(value);
    if (exp_y) {
      let expires = new Date(exp_y, exp_m, exp_d);
      cookie_string += '; expires=' + expires.toGMTString();
    }
    if (path) {
      cookie_string += '; path=' + escape(path);
    }
    if (domain) {
      cookie_string += '; domain=' + escape(domain);
    }
    if (secure) {
      cookie_string += '; secure';
    }
    document.cookie = cookie_string;
  }

  static getCookie(cookie_name) {
    let results = document.cookie.match(
      '(^|;) ?' + cookie_name + '=([^;]*)(;|$)'
    );
    // console.log('Cookie results: ', results);
    if (results) {
      return unescape(results[2]);
    } else {
      return null;
    }
  }

  static getCookieString(name, defaultVal = '') {
    const val = CookieUtils.getCookie(name);
    // console.log(name + ' = ' + val + ' (default: ' + defaultVal + ' )');
    if (!val || val === 'undefined' || val === 'null' || val === '') {
      CookieUtils.setCookie(name, defaultVal);
      return defaultVal;
    }
    return val;
  }

  static getCookieBool(name, defaultVal = false) {
    const val = CookieUtils.getCookieString(name, defaultVal);
    return !!JSON.parse(String(val).toLowerCase());
  }

  static getCookieNumber(name, defaultVal = 0) {
    const val = CookieUtils.getCookieString(name, defaultVal);
    return Number(val);
  }
}

export {
  getRandomInt,
  randomRGB,
  randomName,
  rgbToHex,
  hexToRgb,
  getLabelColor,
  hideNotification,
  runStatusUpdater,
  describeError,
};
