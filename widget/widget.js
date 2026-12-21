// @ts-check
// The widget that runs on our customers' websites. Plain browser JavaScript, no build step,
// no dependencies. The server serves this file at a versioned URL (/widget/<version>/widget.js)
// and the tiny /widget.js loader from the embed snippet points to it.
//
// Rules this file follows:
// - Draw inside a shadow root, so the host page's CSS can't break the form and ours can't leak out.
// - Owner text (title, labels, messages) is only ever set with textContent, never as HTML.
// - Never throw into the host page: every failure ends in a console warning or a message on the form.
(function () {
  'use strict';

  /**
   * @typedef {{ name: string, label: string, kind: 'email' | 'text' | 'textarea' | 'tel', required: boolean, maxLength: number }} Field
   * @typedef {{ position: 'inline' | 'bottom-right' | 'bottom-left' | 'center', primaryColor: string, successMessage: string }} DisplayOptions
   * @typedef {{ id: string, type: string, title: string, description: string | null, buttonText: string, fields: Field[], displayOptions: DisplayOptions }} WidgetConfig
   * @typedef {{ widget: WidgetConfig, submitPath: string }} ConfigResponse
   * @typedef {{ widgetId: string, host: HTMLElement, apiBase: string }} MountRequest
   * @typedef {{ push: (request: MountRequest) => number }} MountQueue
   */

  var HONEYPOT_FIELD = '_hp';
  var SEND_TIMEOUT_MS = 15000;
  var HEX_COLOUR = /^#[0-9A-Fa-f]{6}$/;

  var MESSAGES = {
    sending: 'Sending...',
    network: "Couldn't connect. Check your connection and try again.",
    rateLimited: 'Too many tries. Please wait a minute and try again.',
    tooLarge: 'That is too long. Please shorten your answers.',
    notAllowed: "This form isn't available on this website.",
    fixFields: 'Please fix the highlighted fields.',
    generic: 'Something went wrong. Please try again.',
  };

  var STYLES =
    ':host{all:initial}' +
    '.fr-card{box-sizing:border-box;width:100%;max-width:360px;padding:20px;border-radius:12px;background:#fff;color:#111827;' +
    'font:14px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.15);border:1px solid #e5e7eb}' +
    '.fr-card *{box-sizing:border-box}' +
    '.fr-fixed{position:fixed;z-index:2147483000;bottom:16px}' +
    '.fr-bottom-right{right:16px}.fr-bottom-left{left:16px}' +
    '.fr-center{position:fixed;z-index:2147483000;top:50%;left:50%;transform:translate(-50%,-50%)}' +
    '.fr-title{margin:0 24px 6px 0;font-size:18px;font-weight:600}' +
    '.fr-description{margin:0 0 12px;color:#4b5563}' +
    '.fr-field{margin-bottom:12px}' +
    '.fr-label{display:block;margin-bottom:4px;font-weight:500}' +
    '.fr-input{width:100%;padding:8px 10px;border:1px solid #d1d5db;border-radius:8px;font:inherit;color:inherit;background:#fff}' +
    '.fr-input[aria-invalid=true]{border-color:#dc2626}' +
    'textarea.fr-input{min-height:80px;resize:vertical}' +
    '.fr-error{margin-top:4px;color:#dc2626;font-size:13px}' +
    '.fr-button{width:100%;padding:10px;border:0;border-radius:8px;background:var(--fr-primary);color:#fff;font:inherit;font-weight:600;cursor:pointer}' +
    '.fr-button:disabled{opacity:.6;cursor:default}' +
    '.fr-status{margin-top:10px}.fr-status:empty{margin:0}' +
    '.fr-status[data-kind=error]{color:#dc2626}' +
    '.fr-success{margin:0;font-size:16px;font-weight:500}' +
    '.fr-close{position:absolute;top:8px;right:10px;border:0;background:none;font-size:20px;line-height:1;color:#6b7280;cursor:pointer}' +
    '.fr-hp{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}';

  /**
   * @param {string} tag
   * @param {string} [className]
   * @param {string} [text]
   * @returns {HTMLElement}
   */
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    // textContent only: whatever the owner typed is shown as words, never run as code.
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // A fresh key for one form send. randomUUID only exists on https (and localhost),
  // so plain-http sites fall back to 16 random bytes in hex.
  /** @returns {string} */
  function newIdempotencyKey() {
    var c = window.crypto;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    var bytes = new Uint8Array(16);
    c.getRandomValues(bytes);
    var hex = '';
    for (var i = 0; i < bytes.length; i++) hex += (bytes[i] || 0).toString(16).padStart(2, '0');
    return hex;
  }

  /**
   * @param {string} url
   * @param {RequestInit} init
   * @returns {Promise<Response>}
   */
  function fetchWithTimeout(url, init) {
    if (typeof AbortController !== 'function') return fetch(url, init);
    var controller = new AbortController();
    var timer = setTimeout(function () {
      controller.abort();
    }, SEND_TIMEOUT_MS);
    init.signal = controller.signal;
    return fetch(url, init).finally(function () {
      clearTimeout(timer);
    });
  }

  /**
   * Draws one widget into its host element and wires up sending.
   * @param {HTMLElement} host
   * @param {ConfigResponse} config
   * @param {string} apiBase
   */
  function render(host, config, apiBase) {
    var widget = config.widget;
    var display = widget.displayOptions;
    var root = host.shadowRoot || host.attachShadow({ mode: 'open' });
    while (root.firstChild) root.removeChild(root.firstChild);

    root.appendChild(el('style', undefined, STYLES));

    var card = el('div', 'fr-card');
    card.setAttribute('data-widget-type', widget.type);
    card.style.setProperty('--fr-primary', HEX_COLOUR.test(display.primaryColor) ? display.primaryColor : '#2563eb');
    if (display.position === 'bottom-right' || display.position === 'bottom-left') {
      card.className += ' fr-fixed fr-' + display.position;
    } else if (display.position === 'center') {
      card.className += ' fr-center';
    }
    card.setAttribute('role', 'region');
    card.setAttribute('aria-label', widget.title);
    root.appendChild(card);

    // Floating widgets cover part of the page, so the visitor must be able to close them.
    if (display.position !== 'inline') {
      var close = el('button', 'fr-close', '\u00d7');
      close.setAttribute('type', 'button');
      close.setAttribute('aria-label', 'Close');
      close.addEventListener('click', function () {
        host.style.display = 'none';
      });
      card.appendChild(close);
    }

    card.appendChild(el('h2', 'fr-title', widget.title));
    if (widget.description) card.appendChild(el('p', 'fr-description', widget.description));

    var form = /** @type {HTMLFormElement} */ (el('form'));
    card.appendChild(form);

    /** @type {Record<string, { input: HTMLInputElement | HTMLTextAreaElement, error: HTMLElement }>} */
    var inputs = {};
    widget.fields.forEach(function (field, index) {
      var id = 'fr-' + widget.id + '-' + index;
      var wrap = el('div', 'fr-field');
      var label = el('label', 'fr-label', field.label + (field.required ? ' *' : ''));
      label.setAttribute('for', id);

      var input = /** @type {HTMLInputElement | HTMLTextAreaElement} */ (
        el(field.kind === 'textarea' ? 'textarea' : 'input', 'fr-input')
      );
      if (input instanceof HTMLInputElement) input.type = field.kind === 'text' ? 'text' : field.kind;
      if (field.kind === 'email') input.autocomplete = 'email';
      if (field.kind === 'tel') input.autocomplete = 'tel';
      input.id = id;
      input.name = field.name;
      input.required = field.required;
      input.maxLength = field.maxLength;

      var error = el('div', 'fr-error');
      error.id = id + '-error';
      error.hidden = true;
      input.setAttribute('aria-describedby', error.id);

      wrap.appendChild(label);
      wrap.appendChild(input);
      wrap.appendChild(error);
      form.appendChild(wrap);
      inputs[field.name] = { input: input, error: error };
    });

    // The honeypot: off-screen, skipped by keyboard and screen readers, ignored by autofill.
    // People never fill it in; simple bots fill in every input they find.
    var trap = el('div', 'fr-hp');
    trap.setAttribute('aria-hidden', 'true');
    var trapInput = /** @type {HTMLInputElement} */ (el('input'));
    trapInput.type = 'text';
    trapInput.name = HONEYPOT_FIELD;
    trapInput.tabIndex = -1;
    trapInput.autocomplete = 'off';
    trap.appendChild(trapInput);
    form.appendChild(trap);

    var button = /** @type {HTMLButtonElement} */ (el('button', 'fr-button', widget.buttonText));
    button.type = 'submit';
    form.appendChild(button);

    var status = el('div', 'fr-status');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    form.appendChild(status);

    /**
     * @param {string} text
     * @param {'info' | 'error'} [kind]
     */
    function showStatus(text, kind) {
      status.textContent = text;
      status.setAttribute('data-kind', kind || 'info');
    }

    function clearFieldErrors() {
      Object.keys(inputs).forEach(function (name) {
        var entry = inputs[name];
        if (!entry) return;
        entry.error.textContent = '';
        entry.error.hidden = true;
        entry.input.removeAttribute('aria-invalid');
      });
    }

    /** @param {Array<{ field?: string, message?: string }>} details */
    function showFieldErrors(details) {
      var shown = false;
      details.forEach(function (detail) {
        var name = String(detail.field || '').replace(/^data\./, '');
        var entry = inputs[name];
        if (!entry) return;
        entry.error.textContent = String(detail.message || 'Please check this field');
        entry.error.hidden = false;
        entry.input.setAttribute('aria-invalid', 'true');
        shown = true;
      });
      showStatus(shown ? MESSAGES.fixFields : MESSAGES.generic, 'error');
    }

    // The key belongs to one exact set of answers. Pressing the button again with the same
    // answers (after a timeout or a dropped connection) reuses it, so the server stores the
    // signup once. Changed answers are a new send and get a new key.
    var pending = { body: '', key: '' };

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (button.disabled) return;

      /** @type {Record<string, string>} */
      var data = {};
      Object.keys(inputs).forEach(function (name) {
        var entry = inputs[name];
        if (entry) data[name] = entry.input.value;
      });
      data[HONEYPOT_FIELD] = trapInput.value;

      var body = JSON.stringify({ data: data });
      if (body !== pending.body) pending = { body: body, key: newIdempotencyKey() };

      clearFieldErrors();
      button.disabled = true;
      showStatus(MESSAGES.sending);

      fetchWithTimeout(apiBase + config.submitPath, {
        method: 'POST',
        mode: 'cors',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': pending.key },
        body: body,
      })
        .then(function (res) {
          if (res.status === 201) {
            form.hidden = true;
            card.appendChild(el('p', 'fr-success', display.successMessage));
            return;
          }
          return res
            .json()
            .catch(function () {
              return null;
            })
            .then(function (/** @type {any} */ payload) {
              var error = (payload && payload.error) || {};
              if (res.status === 400 && Array.isArray(error.details)) {
                pending = { body: '', key: '' };
                showFieldErrors(error.details);
              } else if (res.status === 429) {
                showStatus(MESSAGES.rateLimited, 'error');
              } else if (res.status === 413) {
                pending = { body: '', key: '' };
                showStatus(MESSAGES.tooLarge, 'error');
              } else if (res.status === 403) {
                showStatus(MESSAGES.notAllowed, 'error');
              } else {
                showStatus(MESSAGES.generic, 'error');
              }
            });
        })
        .catch(function () {
          // No answer at all (offline, timeout, blocked). Keep the key for the retry.
          showStatus(MESSAGES.network, 'error');
        })
        .finally(function () {
          button.disabled = false;
        });
    });
  }

  /** @param {MountRequest} request */
  function mount(request) {
    var url = request.apiBase + '/widgets/' + encodeURIComponent(request.widgetId) + '/config';
    // Normal browser caching applies: the server's Cache-Control and ETag decide when this hits the network.
    fetch(url, { mode: 'cors', credentials: 'omit' })
      .then(function (res) {
        if (!res.ok) throw new Error('config request failed with ' + res.status);
        return res.json();
      })
      .then(function (/** @type {ConfigResponse} */ config) {
        render(request.host, config, request.apiBase);
        request.host.setAttribute('data-state', 'ready');
      })
      .catch(function (err) {
        request.host.setAttribute('data-state', 'error');
        console.warn('[FlyRank widget] could not load widget ' + request.widgetId + ': ' + (err && err.message));
      });
    return 0;
  }

  // The loader pushes one request per snippet onto window.FlyRankWidgetQueue, maybe before this
  // file has arrived. Mount everything already waiting, then swap the queue for an object whose
  // push mounts straight away, so snippets that run later still work.
  var w = /** @type {Window & { FlyRankWidgetQueue?: MountRequest[] | MountQueue }} */ (window);
  var waiting = w.FlyRankWidgetQueue;
  w.FlyRankWidgetQueue = { push: mount };
  if (Array.isArray(waiting)) waiting.forEach(mount);
})();
