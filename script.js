import {parseFinancialLine,normalizeOrderReference,summarizeActivity,mismatchAdvice} from './intelligence-utils.js';
import { parseOrderLine, freshBatchCopy, bulkDiscount, moveRow, dailySummary } from './workflow-utils.js';
import { normalizePreferences, readBackup } from './productivity-utils.js';
import { buildCustomerNote, calculateAdjustment, calculateFee, formatMoney } from './calculator-utils.js';

const STORAGE_KEYS = {
  settings: 'backerfee-settings-v3',
  batchDraft: 'backerfee-batch-draft-v1',
  singleDraft: 'backerfee:draft',
};

const DEFAULT_TAX_RATE = 7.75;
let taxRate = DEFAULT_TAX_RATE; // Estimate only; confirm the actual order tax in Minted.
const DECIMAL_PATTERN = /^\d+(?:\.\d{0,2})?$|^\.\d{1,2}$/;
const priceFormatter = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

const form = document.getElementById('calculatorForm');
const backerInput = document.getElementById('backer');
const discountInput = document.getElementById('discount');
const customDiscountInput = document.getElementById('customDiscount');
const saveCustomPresetBtn = document.getElementById('saveCustomPresetBtn');
const customPresetBtn = document.getElementById('customPresetBtn');
const customDiscountError = document.getElementById('customDiscountError');
const result = document.getElementById('result');
const total = document.getElementById('total');
const resultsSection = document.getElementById('results');
const adjAmount = document.getElementById('adjAmount');
const adjTax = document.getElementById('adjTax');
const taxRateInput = document.getElementById('taxRate');
const taxRateError = document.getElementById('taxRateError');
const adjMintedTotal = document.getElementById('adjMintedTotal');
const adjMintedTotalCheck = document.getElementById('adjMintedTotalCheck');
const adjTaxLabel = document.querySelector('label[for="adjTax"]');
const adjTotalLabel = document.querySelector('label[for="adjTotal"]');
const adjUseTaxInput = document.getElementById('adjUseTax');
const adjLimitWarning = document.getElementById('adjLimitWarning');
const adjSubtotal = document.getElementById('adjSubtotal');
const adjTotal = document.getElementById('adjTotal');
const adjStatus = document.getElementById('adjStatus');
const adjShipInput = document.getElementById('adjShip');
const noteText = document.getElementById('noteText');
const noteEmpty = document.getElementById('noteEmpty');
const noteState = document.getElementById('noteState');
const copyBtn = document.getElementById('copyBtn');
const copyStatus = document.getElementById('copyStatus');
const noteCopyGuard = document.getElementById('noteCopyGuard');
const resetBtn = document.getElementById('resetBtn');
const themeBtn = document.getElementById('themeBtn');
const themeIcon = document.getElementById('themeIcon');
const resetConfirmation = document.getElementById('resetConfirmation');
const cancelResetBtn = document.getElementById('cancelResetBtn');
const confirmResetBtn = document.getElementById('confirmResetBtn');
const modeSingleBtn = document.getElementById('modeSingleBtn');
const modeBatchBtn = document.getElementById('modeBatchBtn');
const batchPanel = document.getElementById('batchPanel');
const batchRows = document.getElementById('batchRows');
const addBatchRowBtn = document.getElementById('addBatchRowBtn');
const copyAllNotesBtn = document.getElementById('copyAllNotesBtn');
const batchStatus = document.getElementById('batchStatus');
const batchNoteText = document.getElementById('batchNoteText');
const batchNoteState = document.getElementById('batchNoteState');
const batchNoteGuard = document.getElementById('batchNoteGuard');
const dashboardCard = document.querySelector('.dashboard-card');
const pageShell = document.querySelector('.page-shell');
const textSwapTimers = new WeakMap();
const copyFeedbackTimers = new WeakMap();

let calculated = null;
let currentAdjustment = null;
let customDiscountPreset = '';
let noteWasEdited = false;
let copyFeedbackTimer = null;
let currentMode = 'single';
let batchRowId = 0;
let batchResults = [];
let lastResetSnapshot = null;
let resultsAnimationTimer = null;
let displayedResults = {
  discountAmount: 0,
  discountedPrice: 0
};

const money = formatMoney;

function fitNote(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = (el.scrollHeight + 2) + 'px';
}

window.addEventListener('resize', () => {
  fitNote(currentMode === 'batch' ? batchNoteText : noteText);
});

function prefersReducedMotion() {
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

function motionMilliseconds(name, fallback) {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) return fallback;
  return raw.endsWith('s') && !raw.endsWith('ms') ? value * 1000 : value;
}

function setInputMotionError(input, hasError, { shake = false } = {}) {
  if (!input) return;
  if (hasError) input.classList.add('t-input');
  input.classList.toggle('is-error', Boolean(hasError));

  if (!hasError || !shake || prefersReducedMotion()) {
    if (input._shakeTimer) window.clearTimeout(input._shakeTimer);
    input._shakeTimer = null;
    input.classList.remove('is-shaking');
    return;
  }

  if (input._shakeTimer) window.clearTimeout(input._shakeTimer);
  input.classList.remove('is-shaking');
  void input.offsetWidth;
  input.classList.add('is-shaking');
  const shakeMs = motionMilliseconds('--shake-dur-a', 80) * 2 +
    motionMilliseconds('--shake-dur-b', 60) * 2;
  input._shakeTimer = window.setTimeout(() => {
    input.classList.remove('is-shaking');
    input._shakeTimer = null;
  }, shakeMs + 20);
}

function safeRemoveStorage(key) {
  try {
    localStorage.removeItem(key);
  } catch (_) {}
}

function parseTaxRate(raw) {
  const text = String(raw ?? '').trim();
  if (!text || !DECIMAL_PATTERN.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) && value > 0 && value <= 100 ? value : null;
}

function updateTaxRateLabels() {
  document.querySelectorAll('.adjustment-target-label').forEach((label) => {
    label.textContent = 'Estimate: ' + taxRate + '%';
  });
}

function saveSettings() {
  try {
    localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify({
      backer: backerInput.value,
      discount: discountInput.value,
      shippingAdjustment: adjShipInput.value,
      taxRate: String(taxRate),
      customDiscount: customDiscountPreset,
      theme: document.documentElement.dataset.theme || 'light'
    }));
  } catch (_) {}
}

function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.settings);
    const data = raw ? JSON.parse(raw) : {};
    if (!data || typeof data !== 'object') throw new Error('Invalid settings');
    if (typeof data.backer === 'string') backerInput.value = data.backer;
    if (typeof data.discount === 'string') discountInput.value = data.discount;
    const savedTaxRate = parseTaxRate(data.taxRate);
    taxRate = savedTaxRate === null ? DEFAULT_TAX_RATE : savedTaxRate;
    taxRateInput.value = String(taxRate);
    updateTaxRateLabels();
    if (typeof data.shippingAdjustment === 'string' && data.shippingAdjustment.length <= 12) adjShipInput.value = data.shippingAdjustment;
    if (typeof data.customDiscount === 'string') {
      const customDiscount = Number(data.customDiscount);
      if (DECIMAL_PATTERN.test(data.customDiscount) && Number.isFinite(customDiscount) && customDiscount >= 0 && customDiscount <= 100) {
        customDiscountPreset = data.customDiscount;
      }
    }
    renderCustomPreset();
    applyTheme(data.theme === 'dark' || data.theme === 'light'
      ? data.theme
      : (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'), { animate: false });
  } catch (_) {
    taxRate = DEFAULT_TAX_RATE;
    taxRateInput.value = String(DEFAULT_TAX_RATE);
    updateTaxRateLabels();
    safeRemoveStorage(STORAGE_KEYS.settings);
    applyTheme('light', { animate: false });
  }
}

function setCustomDiscountError(message, { shake = false } = {}) {
  const hasError = Boolean(message);
  customDiscountInput.setAttribute('aria-invalid', hasError ? 'true' : 'false');
  customDiscountError.textContent = message;
  setInputMotionError(customDiscountInput, hasError, { shake });
}

function validateCustomDiscount({ shake = false } = {}) {
  const raw = customDiscountInput.value.trim();
  const discount = Number(raw);
  const valid = Boolean(raw) && DECIMAL_PATTERN.test(raw) &&
    Number.isFinite(discount) && discount >= 0 && discount <= 100;
  const message = valid
    ? ''
    : 'Enter a custom discount from 0% to 100%, with up to 2 decimals.';
  setCustomDiscountError(message, { shake });
  return valid;
}

function renderCustomPreset() {
  const hasCustomPreset = Boolean(customDiscountPreset);
  customDiscountInput.value = customDiscountPreset;
  customPresetBtn.hidden = !hasCustomPreset;
  customPresetBtn.dataset.discount = customDiscountPreset;
  customPresetBtn.textContent = hasCustomPreset ? 'Custom ' + Number(customDiscountPreset) + '%' : '';
  customPresetBtn.setAttribute('aria-label', hasCustomPreset
    ? 'Apply custom discount preset of ' + Number(customDiscountPreset) + '%'
    : 'Custom discount preset');
  setCustomDiscountError('');
}

function saveCustomPreset() {
  const raw = customDiscountInput.value.trim();
  const discount = Number(raw);

  if (!raw || !DECIMAL_PATTERN.test(raw) || !Number.isFinite(discount) || discount < 0 || discount > 100) {
    setCustomDiscountError('Enter a custom discount from 0% to 100%, with up to 2 decimals.');
    customDiscountInput.focus();
    return false;
  }

  customDiscountPreset = raw;
  renderCustomPreset();
  saveSettings();
  updatePresetState();
  return true;
}

function applyUrlParams() {
  const params = new URLSearchParams(window.location.search);
  let applied = false;

  const priceParam = params.get('price');
  if (priceParam !== null) {
    const normalizedPrice = priceParam.trim().replace(/,/g, '');
    const price = Number(normalizedPrice);
    if (DECIMAL_PATTERN.test(normalizedPrice) && Number.isFinite(price) && price >= 0) {
      backerInput.value = normalizedPrice;
      applied = true;
    }
  }

  const discountParam = params.get('discount');
  if (discountParam !== null) {
    const normalizedDiscount = discountParam.trim();
    const discount = Number(normalizedDiscount);
    if (DECIMAL_PATTERN.test(normalizedDiscount) && Number.isFinite(discount) && discount >= 0 && discount <= 100) {
      discountInput.value = normalizedDiscount;
      applied = true;
    }
  }

  return applied;
}


function applyTheme(theme, { animate = false } = {}) {
  document.documentElement.dataset.theme = theme;
  const dark = theme === 'dark';

  if (animate) {
    themeIcon.classList.remove('is-switching');
    void themeIcon.offsetWidth;
    themeIcon.classList.add('is-switching');
  }

  themeIcon.textContent = dark ? '☀' : '☾';
  themeBtn.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
  themeBtn.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
}

function setFieldError(input, errorId, message, { shake = false } = {}) {
  const hasError = Boolean(message);
  const field = input.closest('.field');
  const error = document.getElementById(errorId);
  field.classList.toggle('invalid', hasError);
  error.textContent = message;
  input.setAttribute('aria-invalid', hasError ? 'true' : 'false');
  setInputMotionError(input, hasError, { shake });
}

function readValues() {
  const backerRaw = backerInput.value.trim();
  const discountRaw = discountInput.value.trim();
  const normalizedBackerRaw = backerRaw.replace(/,/g, '');
  const backer = Number(normalizedBackerRaw);
  const discount = Number(discountRaw);

  const validDecimal = (raw) => Boolean(raw) && DECIMAL_PATTERN.test(raw);

  return {
    backerRaw,
    discountRaw,
    normalizedBackerRaw,
    backer,
    discount,
    validBacker: validDecimal(normalizedBackerRaw) && Number.isFinite(backer) && backer >= 0,
    validDiscount: validDecimal(discountRaw) && Number.isFinite(discount) && discount >= 0 && discount <= 100
  };
}

function validate({ showErrors = false, shakeErrors = false } = {}) {
  const values = readValues();

  const backerMessage = values.validBacker
    ? ''
    : 'Enter a valid price from $0.00 with up to 2 decimals.';
  const discountMessage = values.validDiscount
    ? ''
    : 'Enter a discount from 0% to 100%, with up to 2 decimals.';

  if (showErrors || values.backerRaw) {
    setFieldError(backerInput, 'backerError', backerMessage, { shake: shakeErrors });
  } else {
    setFieldError(backerInput, 'backerError', '');
  }

  if (showErrors || values.discountRaw) {
    setFieldError(discountInput, 'discountError', discountMessage, { shake: shakeErrors });
  } else {
    setFieldError(discountInput, 'discountError', '');
  }

  return values.validBacker && values.validDiscount
    ? { backer: values.backer, discount: values.discount }
    : null;
}

const MOTION_INPUT_PAUSE_MS = 200;

function cancelDigitDisplay(element, value = element.textContent) {
  if (element._digitAnimationTimer) window.clearTimeout(element._digitAnimationTimer);
  element._digitAnimationTimer = null;
  const nextText = String(value);
  element.textContent = nextText;
  element._digitStableText = nextText.replace(/\s+/g, '');
}

function renderDigitAnimation(element, previousText, nextText) {
  let same = 0;
  while (same < previousText.length && same < nextText.length && previousText[same] === nextText[same]) {
    same += 1;
  }

  const group = document.createElement('span');
  group.className = 't-digit-group';
  nextText.split('').forEach((character, index, characters) => {
    const digit = document.createElement('span');
    digit.className = 't-digit';
    digit.textContent = character;
    if (index < same) digit.dataset.same = '';
    if (index === characters.length - 2) digit.dataset.stagger = '1';
    else if (index === characters.length - 1) digit.dataset.stagger = '2';
    group.appendChild(digit);
  });

  element.replaceChildren(group);
  void group.offsetHeight;
  group.classList.add('is-animating');
  element._digitStableText = nextText;
}

function scheduleDigitAnimation(element, previousStableText, nextText) {
  if (element._digitAnimationTimer) window.clearTimeout(element._digitAnimationTimer);
  element._digitAnimationTimer = null;
  if (prefersReducedMotion() || !previousStableText || previousStableText === nextText) {
    element.textContent = nextText;
    element._digitStableText = nextText;
    return;
  }

  element._digitAnimationTimer = window.setTimeout(() => {
    element._digitAnimationTimer = null;
    if (element.textContent.replace(/\s+/g, '') !== nextText) return;
    if (prefersReducedMotion()) {
      element.textContent = nextText;
      element._digitStableText = nextText;
      return;
    }
    renderDigitAnimation(element, previousStableText, nextText);
  }, MOTION_INPUT_PAUSE_MS);
}

function setDigitDisplay(element, value, { restart = false } = {}) {
  const nextText = String(value);
  const visibleText = element.textContent.replace(/\s+/g, '');
  const previousStableText = element._digitStableText ?? visibleText;

  if (visibleText === nextText) {
    if (restart) scheduleDigitAnimation(element, previousStableText, nextText);
    return;
  }

  element._digitStableText = previousStableText;
  element.textContent = nextText;
  scheduleDigitAnimation(element, previousStableText, nextText);
}

function clearPopInputMotion(input) {
  if (input._digitPopDebounceTimer) window.clearTimeout(input._digitPopDebounceTimer);
  if (input._digitPopTimer) window.clearTimeout(input._digitPopTimer);
  input._digitPopDebounceTimer = null;
  input._digitPopTimer = null;
  input.classList.remove('t-number-field-pop');
}

function schedulePopInputAnimation(input, nextValue) {
  input._digitPopDebounceTimer = window.setTimeout(() => {
    input._digitPopDebounceTimer = null;
    if (input.value !== nextValue || prefersReducedMotion()) return;

    input.classList.remove('t-number-field-pop');
    void input.offsetWidth;
    input.classList.add('t-number-field-pop');
    input._digitPopTimer = window.setTimeout(() => {
      input.classList.remove('t-number-field-pop');
      input._digitPopTimer = null;
    }, motionMilliseconds('--digit-dur', 320) + 40);
  }, MOTION_INPUT_PAUSE_MS);
}

function setPopInputValue(input, value) {
  const nextValue = value === null || value === undefined ? '' : String(value);
  const previousValue = input.value;
  input.value = nextValue;

  if (!nextValue) {
    clearPopInputMotion(input);
    return;
  }
  if (prefersReducedMotion()) {
    clearPopInputMotion(input);
    return;
  }
  if (previousValue === nextValue) {
    if (input._digitPopDebounceTimer) {
      window.clearTimeout(input._digitPopDebounceTimer);
      input._digitPopDebounceTimer = null;
      schedulePopInputAnimation(input, nextValue);
    } else if (input._digitPopTimer) {
      clearPopInputMotion(input);
      schedulePopInputAnimation(input, nextValue);
    }
    return;
  }

  clearPopInputMotion(input);
  schedulePopInputAnimation(input, nextValue);
}

function animateMoney(element, from, to) {
  setDigitDisplay(element, money(to), { restart: from === to });
}

function updateResults(data) {
  resultsSection.setAttribute('aria-busy', 'true');
  animateMoney(result, displayedResults.discountAmount, data.discountAmount);
  animateMoney(total, displayedResults.discountedPrice, data.discountedPrice);
  displayedResults = {
    discountAmount: data.discountAmount,
    discountedPrice: data.discountedPrice
  };

  if (resultsAnimationTimer) clearTimeout(resultsAnimationTimer);
  resultsAnimationTimer = window.setTimeout(() => {
    resultsSection.setAttribute('aria-busy', 'false');
  }, prefersReducedMotion() ? 0 : 320);
}

function readAdjustmentField(input, max = Infinity) {
  const raw = input.value.trim();
  if (!raw) return { empty: true, ok: true, value: 0 };
  const value = Number(raw);
  const ok = DECIMAL_PATTERN.test(raw) && Number.isFinite(value) && Number.isSafeInteger(Math.round(value * 100)) && value >= 0 && value <= Math.min(max, 999999999.99);
  return { empty: false, ok, value };
}

function estimateTaxCents(amountCents) {
  return Number((BigInt(amountCents) * BigInt(Math.round(taxRate * 100)) + 5000n) / 10000n);
}

function adjustmentCents(amountValue, shipValue, taxOverrideCents = null, includeTax = true) {
  const amountCents = Math.round(amountValue * 100);
  const shipCents = Math.round(shipValue * 100);
  const taxCents = includeTax
    ? (taxOverrideCents === null ? estimateTaxCents(amountCents) : Math.max(0, Math.round(taxOverrideCents)))
    : 0;
  const subtotalCents = amountCents + taxCents;
  return { amountCents, taxCents, subtotalCents, shipCents, totalCents: subtotalCents + shipCents };
}

function updateMintedTotalComparison(input, status, totalCents) {
  const raw = input.value.trim();
  status.classList.remove('is-success', 'is-warning');
  input.setAttribute('aria-invalid', 'false');
  if (!raw) {
    status.textContent = '';
    return;
  }

  const mintedTotal = readAdjustmentField(input);
  if (!mintedTotal.ok) {
    input.setAttribute('aria-invalid', 'true');
    status.textContent = 'Enter a valid Minted total (up to 2 decimals).';
    status.classList.add('is-warning');
    return;
  }
  if (!Number.isSafeInteger(totalCents)) {
    status.textContent = 'Enter valid adjustment values to compare with Minted.';
    status.classList.add('is-warning');
    return;
  }

  const mintedCents = Math.round(mintedTotal.value * 100);
  if (totalCents === mintedCents) {
    status.textContent = 'Matches Minted';
    status.classList.add('is-success');
    return;
  }
  status.textContent = 'Mismatch: app ' + money(totalCents / 100) +
    ', Minted ' + money(mintedCents / 100) +
    ', difference ' + money(Math.abs(mismatchAdvice(totalCents,mintedCents).differenceCents) / 100) + '. Recheck amount, shipping and actual tax.';
  status.classList.add('is-warning');
}

// Per-row version of computeAdjustment() for Batch.
function applyBatchAdjustment(row, data) {
  const amountInput = row.querySelector('.batch-adj-amount');
  const shipInput = row.querySelector('.batch-adj-ship');
  const taxOut = row.querySelector('.batch-adj-tax');
  const useTaxInput = row.querySelector('.batch-adj-use-tax');
  const subtotalOut = row.querySelector('.batch-adj-subtotal');
  const totalOut = row.querySelector('.batch-adj-total');
  const mintedTotalInput = row.querySelector('.batch-adj-minted-total');
  const mintedTotalStatus = row.querySelector('.batch-adj-total-check');
  const status = row.querySelector('.batch-adj-status');
  const limitWarning = row.querySelector('.batch-adj-limit-warning');

  const clear = (message, warn = false) => {
    taxOut.disabled = !useTaxInput.checked;
    taxOut.value = useTaxInput.checked ? '' : '0.00';
    subtotalOut.value = '';
    totalOut.value = '';
    totalOut.classList.remove('t-number-field-pop');
    clearPopInputMotion(totalOut);
    limitWarning.hidden = true;
    status.textContent = message;
    status.classList.remove('is-success', 'is-warning');
    if (warn) status.classList.add('is-warning');
    updateMintedTotalComparison(mintedTotalInput, mintedTotalStatus, null);
    return null;
  };

  const amount = readAdjustmentField(amountInput);
  const ship = readAdjustmentField(shipInput);
  const taxRaw = taxOut.value.trim();
  const tax = readAdjustmentField(taxOut);
  let taxEdited = row.dataset.taxEdited === '1';
  if (taxEdited && !taxRaw && document.activeElement !== taxOut) {
    row.dataset.taxEdited = '';
    taxEdited = false;
  }
  const taxLabel = taxOut.closest('.batch-adj-field')?.querySelector('.batch-adj-label > span');
  const totalLabel = totalOut.closest('.batch-adj-field')?.querySelector('.batch-adj-label > span');
  const taxUnconfirmed = useTaxInput.checked && !taxEdited;
  taxLabel.textContent = !useTaxInput.checked ? 'Tax excluded'
    : (taxEdited ? 'Tax from Minted' : 'Estimated tax');
  if (totalLabel) totalLabel.textContent = taxUnconfirmed ? 'Total Adjustment (estimate)' : 'Total Adjustment';
  totalOut.classList.toggle('is-unconfirmed', taxUnconfirmed);
  totalOut.setAttribute('aria-label', taxUnconfirmed
    ? 'Estimated total adjustment, not final until tax is replaced with Minted tax'
    : 'Calculated total adjustment');
  taxOut.disabled = !useTaxInput.checked;
  amountInput.setAttribute('aria-invalid', amount.ok ? 'false' : 'true');
  shipInput.setAttribute('aria-invalid', ship.ok ? 'false' : 'true');
  taxOut.setAttribute('aria-invalid', !useTaxInput.checked || !taxEdited || tax.ok ? 'false' : 'true');
  setInputMotionError(amountInput, !amount.ok);
  setInputMotionError(shipInput, !ship.ok);
  setInputMotionError(taxOut, useTaxInput.checked && taxEdited && !tax.ok);

  if (!data || amount.empty) return clear('Enter a price and discount to see the Minted adjustment.');
  if (!amount.ok || !ship.ok || (useTaxInput.checked && taxEdited && taxRaw && !tax.ok)) {
    return clear('Fix the highlighted values (up to 2 decimals).', true);
  }

  const amountCents = Math.round(amount.value * 100);
  const taxCents = !useTaxInput.checked
    ? 0
    : (taxEdited ? (taxRaw ? Math.round(tax.value * 100) : 0) : estimateTaxCents(amountCents));
  const adj = adjustmentCents(amount.value, ship.value, taxCents, useTaxInput.checked);
  if (!useTaxInput.checked) taxOut.value = '0.00';
  else if (!taxEdited) taxOut.value = (adj.taxCents / 100).toFixed(2);
  else if (taxRaw && document.activeElement !== taxOut) taxOut.value = (adj.taxCents / 100).toFixed(2);
  subtotalOut.value = (adj.subtotalCents / 100).toFixed(2);
  setPopInputValue(totalOut, (adj.totalCents / 100).toFixed(2));
  updateMintedTotalComparison(mintedTotalInput, mintedTotalStatus, adj.totalCents);
  limitWarning.hidden = adj.totalCents < 5000000;
  if (!useTaxInput.checked) {
    status.textContent = 'Tax excluded. Subtotal equals Amount.';
    status.classList.remove('is-warning');
    status.classList.add('is-success');
  } else if (taxEdited) {
    status.textContent = 'Using tax from Minted.';
    status.classList.remove('is-warning');
    status.classList.add('is-success');
  } else {
    status.textContent = 'Unconfirmed total: tax is an estimate. Replace it with Minted\'s tax before using this total.';
    status.classList.remove('is-success');
    status.classList.add('is-warning');
  }
  return adj;
}

function clearAdjustmentResults() {
  currentAdjustment = null;
  if (!adjUseTaxInput.checked) adjTax.value = '0.00';
  adjSubtotal.value = '';
  adjTotal.value = '';
  adjLimitWarning.hidden = true;
  adjTotal.classList.remove('t-number-field-pop');
  clearPopInputMotion(adjTotal);
  updateMintedTotalComparison(adjMintedTotal, adjMintedTotalCheck, null);
}

// Live: runs whenever Amount or Shipping changes.
function computeAdjustment() {
  const amount = readAdjustmentField(adjAmount);
  const ship = readAdjustmentField(adjShipInput);
  const taxRaw = adjTax.value.trim();
  const tax = readAdjustmentField(adjTax);
  let taxEdited = adjTax.dataset.taxEdited === '1';
  if (taxEdited && !taxRaw && document.activeElement !== adjTax) {
    adjTax.dataset.taxEdited = '';
    taxEdited = false;
  }
  const includeTax = adjUseTaxInput.checked;
  adjTax.disabled = !includeTax;
  const taxUnconfirmed = includeTax && !taxEdited;
  if (adjTaxLabel) adjTaxLabel.textContent = !includeTax ? 'Tax excluded'
    : (taxEdited ? 'Tax from Minted' : 'Estimated tax');
  if (adjTotalLabel) adjTotalLabel.textContent = taxUnconfirmed ? 'Total Adjustment (estimate)' : 'Total Adjustment';
  adjTotal.classList.toggle('is-unconfirmed', taxUnconfirmed);
  adjTotal.setAttribute('aria-label', taxUnconfirmed
    ? 'Estimated total adjustment, not final until tax is replaced with Minted tax'
    : 'Calculated total adjustment');

  adjAmount.setAttribute('aria-invalid', amount.ok ? 'false' : 'true');
  adjShipInput.setAttribute('aria-invalid', ship.ok ? 'false' : 'true');
  adjTax.setAttribute('aria-invalid', !includeTax || !taxEdited || tax.ok ? 'false' : 'true');
  setInputMotionError(adjAmount, !amount.ok);
  setInputMotionError(adjShipInput, !ship.ok);
  setInputMotionError(adjTax, includeTax && taxEdited && !tax.ok);
  adjStatus.classList.remove('is-success', 'is-warning');

  const stop = (message, warn = false) => {
    clearAdjustmentResults();
    adjStatus.textContent = message;
    if (warn) adjStatus.classList.add('is-warning');
    updateNote(calculated);
  };

  if (amount.empty) return stop('Enter a price and discount to see the Minted adjustment.');
  if (!amount.ok || !ship.ok || (includeTax && taxEdited && taxRaw && !tax.ok)) {
    return stop('Fix the highlighted values (up to 2 decimals).', true);
  }

  const amountCents = Math.round(amount.value * 100);
  const taxCents = !includeTax ? 0
    : (taxEdited ? (taxRaw ? Math.round(tax.value * 100) : 0) : estimateTaxCents(amountCents));
  currentAdjustment = adjustmentCents(amount.value, ship.value, taxCents, includeTax);
  const { amountCents: adjustedAmountCents, taxCents: appliedTaxCents, subtotalCents, totalCents } = currentAdjustment;

  if (!includeTax) adjTax.value = '0.00';
  else if (!taxEdited) adjTax.value = (appliedTaxCents / 100).toFixed(2);
  else if (taxRaw && document.activeElement !== adjTax) adjTax.value = (appliedTaxCents / 100).toFixed(2);
  adjSubtotal.value = (subtotalCents / 100).toFixed(2);
  setPopInputValue(adjTotal, (totalCents / 100).toFixed(2));
  updateMintedTotalComparison(adjMintedTotal, adjMintedTotalCheck, totalCents);
  adjLimitWarning.hidden = totalCents < 5000000;
  if (!includeTax) {
    adjStatus.textContent = 'Tax excluded. Subtotal equals Amount.';
    adjStatus.classList.add('is-success');
  } else if (taxEdited) {
    adjStatus.textContent = 'Using tax from Minted.';
    adjStatus.classList.add('is-success');
  } else {
    adjStatus.textContent = 'Unconfirmed total: tax is an estimate. Replace it with Minted\'s tax before using this total.';
    adjStatus.classList.add('is-warning');
  }
  updateNote(calculated);
}

// Called whenever the Final Backer Fee changes: Amount follows the fee, tax follows the Amount.
function updateAdjustment(finalFee, { resetTax = true } = {}) {
  adjAmount.value = calculated ? (Math.round(Number(finalFee) * 100) / 100).toFixed(2) : '';
  if (resetTax) {
    adjTax.dataset.taxEdited = '';
    if (!calculated) adjTax.value = '';
  }
  computeAdjustment();
}

function clearResults() {
  updateResults({ discountAmount: 0, discountedPrice: 0 });
  updateAdjustment(0);
}

function noteFee(data) {
  return typeof currentAdjustment?.totalCents === 'number'
    ? currentAdjustment.totalCents / 100
    : data.discountedPrice;
}

function refreshAdjustment() {
  updateAdjustment(calculated?.discountedPrice ?? 0);
  updateNote(calculated);
}

function isSingleCustomerNoteReady() {
  if (!calculated || !currentAdjustment) return false;

  const mintedTotal = readAdjustmentField(adjMintedTotal);
  const totalMatches = !mintedTotal.empty && mintedTotal.ok &&
    Number.isSafeInteger(currentAdjustment.totalCents) &&
    Math.round(mintedTotal.value * 100) === currentAdjustment.totalCents &&
    adjMintedTotalCheck.textContent.trim() === 'Matches Minted';
  if (!totalMatches) return false;

  if (!adjUseTaxInput.checked) return true;

  const tax = readAdjustmentField(adjTax);
  return adjTax.dataset.taxEdited === '1' && !tax.empty && tax.ok;
}

function updateSingleNoteCopyState() {
  const hasDetails = Boolean(calculated && noteText.value.trim());
  const ready = hasDetails && isSingleCustomerNoteReady();
  copyBtn.disabled = !ready;
  noteCopyGuard.hidden = !hasDetails || ready;
  noteCopyGuard.textContent = ready ? '' : (adjUseTaxInput.checked
    ? "Enter Minted's tax and total, then confirm “Matches Minted” before copying this note."
    : "With Include Tax off, enter a Total from Minted that matches the calculated total before copying this note.");

  if (!calculated) {
    noteState.textContent = 'Waiting for valid details';
  } else if (!ready) {
    noteState.textContent = noteWasEdited ? 'Edited — tax and total not confirmed' : 'Tax and total not confirmed';
  } else {
    noteState.textContent = noteWasEdited ? 'Edited — ready to copy' : 'Updated automatically';
  }
}

function updateNote(data, { force = false } = {}) {
  if (!data) {
    if (force || !noteWasEdited) noteText.value = '';
    noteEmpty?.setAttribute('aria-hidden', noteText.value.trim() ? 'true' : 'false');
    fitNote(noteText);
    updateSingleNoteCopyState();
    return;
  }

  const generated = buildCustomerNote({
    ...data,
    discountedPrice: noteFee(data),
    includesLocalTaxes: adjUseTaxInput.checked
  });
  if (force || !noteWasEdited || !noteText.value.trim()) {
    noteText.value = generated;
    noteWasEdited = false;
  }
  noteEmpty?.setAttribute('aria-hidden', noteText.value.trim() ? 'true' : 'false');
  fitNote(noteText);
  updateSingleNoteCopyState();
}

function calculateLive() {
  const values = validate();
  if (!values) {
    calculated = null;
    clearResults();
    updateNote(null);
    copyStatus.textContent = '';
    return false;
  }

  try {
    calculated = calculateFee(values.backer, values.discount);
    updateResults(calculated);
    updateAdjustment(calculated.discountedPrice);
    updateNote(calculated);
    saveSettings();
    return true;
  } catch (error) {
    calculated = null;
    clearResults();
    updateNote(null, { force: true });
    const message = error instanceof RangeError ? error.message : 'Unable to calculate the fee.';
    setFieldError(backerInput, 'backerError', message);
    return false;
  }
}


function readSingleDraftValues() {
  return {
    backer: backerInput.value,
    discount: discountInput.value,
    adjAmount: adjAmount.value,
    adjTax: adjTax.value,
    adjMintedTotal: adjMintedTotal.value,
    adjShip: adjShipInput.value,
    adjUseTax: adjUseTaxInput.checked,
    taxRate: taxRateInput.value,
    // Preserve whether tax was manually entered; an estimate must stay provisional.
    adjTaxEdited: adjTax.dataset.taxEdited === '1'
  };
}

function saveSingleDraft() {
  try {
    localStorage.setItem(STORAGE_KEYS.singleDraft, JSON.stringify(readSingleDraftValues()));
  } catch (_) {
    // Storage may be unavailable in private browsing or when the browser blocks it.
  }
}

function clearBackerFeeDraft() {
  try {
    localStorage.removeItem(STORAGE_KEYS.singleDraft);
  } catch (_) {
    // Storage may be unavailable in private browsing or when the browser blocks it.
  }
}
window.clearBackerFeeDraft = clearBackerFeeDraft;

function restoreSingleDraft(draft = null, { persist = false } = {}) {
  let data = draft;
  if (data === null) {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.singleDraft);
      if (!raw) return false;
      data = JSON.parse(raw);
    } catch (_) {
      return false;
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;

  const assignString = (element, key, maxLength = 64) => {
    if (typeof data[key] === 'string' && data[key].length <= maxLength) {
      element.value = data[key];
    }
  };

  // Restore source fields first, then calculate the fee before restoring the
  // independently editable Minted adjustment fields that calculateLive() can update.
  assignString(backerInput, 'backer');
  assignString(discountInput, 'discount');

  const savedRate = typeof data.taxRate === 'string' ? parseTaxRate(data.taxRate) : null;
  if (savedRate !== null) {
    taxRate = savedRate;
    taxRateInput.value = String(savedRate);
    taxRateInput.setAttribute('aria-invalid', 'false');
    taxRateError.textContent = '';
    updateTaxRateLabels();
  }

  noteWasEdited = false;
  updatePresetState();
  calculateLive();

  assignString(adjAmount, 'adjAmount');
  assignString(adjTax, 'adjTax');
  assignString(adjMintedTotal, 'adjMintedTotal');
  assignString(adjShipInput, 'adjShip');
  if (typeof data.adjUseTax === 'boolean') adjUseTaxInput.checked = data.adjUseTax;
  adjTax.dataset.taxEdited = data.adjTaxEdited === true ? '1' : '';

  // Recompute derived totals, comparison/status text, and the generated note.
  computeAdjustment();
  noteEmpty?.setAttribute('aria-hidden', noteText.value.trim() ? 'true' : 'false');
  updateSingleNoteCopyState();
  fitNote(noteText);
  saveSettings();
  if (persist) saveSingleDraft();
  return true;
}

function initializeSingleDraftPersistence() {
  // Whitelist only Single-mode calculation inputs. This deliberately excludes
  // the generated customer note, custom preset editor, Batch row inputs, theme,
  // and history, all of which have their own behavior/storage.
  [
    backerInput,
    discountInput,
    adjAmount,
    adjTax,
    adjMintedTotal,
    adjShipInput,
    adjUseTaxInput,
    taxRateInput
  ].forEach((element) => {
    element.addEventListener('input', saveSingleDraft);
    element.addEventListener('change', saveSingleDraft);
  });

  // Run after the app's listeners and startup calculation have been installed.
  if (!urlApplied) restoreSingleDraft();
  else saveSingleDraft();
}

function clearCalculatorStorage() {
  try {
    const theme = document.documentElement.dataset.theme || 'light';
    localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify({
      backer: '',
      discount: '',
      shippingAdjustment: '',
      taxRate: String(taxRate),
      customDiscount: customDiscountPreset,
      theme
    }));
  } catch (_) {
    safeRemoveStorage(STORAGE_KEYS.settings);
  }
}


function resetCalculator({ returnFocusToReset = false } = {}) {
  if (currentMode === 'batch') {
    lastResetSnapshot = { mode: 'batch', rows: batchRowsData() };
    renderBatchRows([createEmptyBatchRow(), createEmptyBatchRow()]);
    batchResults = [];
    batchStatus.textContent = '';
    copyAllNotesBtn.disabled = true;
    saveSettings();
    showResetUndoToast();
    if (!returnFocusToReset) batchRows.querySelector('.batch-price')?.focus();
    return;
  }

  lastResetSnapshot = {
    mode: 'single',
    draft: readSingleDraftValues()
  };
  window.clearBackerFeeDraft();

  const retainedTaxRate = taxRate;
  form.reset();
  taxRateInput.value = String(retainedTaxRate);
  taxRate = retainedTaxRate;
  updateTaxRateLabels();
  adjMintedTotal.value = '';
  updateMintedTotalComparison(adjMintedTotal, adjMintedTotalCheck, null);
  calculated = null;
  noteWasEdited = false;
  clearResults();
  noteText.value = '';
  noteEmpty?.setAttribute('aria-hidden', 'false');
  noteState.textContent = 'Waiting for valid details';
  copyBtn.disabled = true;
  copyStatus.textContent = '';
  restoreCopyButton();
  setFieldError(backerInput, 'backerError', '');
  setFieldError(discountInput, 'discountError', '');
  updatePresetState();
  clearCalculatorStorage();
  showResetUndoToast();
  if (!returnFocusToReset) backerInput.focus();
}



function createEmptyBatchRow() {
  batchRowId += 1;
  return { id: batchRowId, name: '', backer: '', discount: '', amount: '', ship: '', tax: '', mintedTotal: '', taxEdited: false, useTax: true, amountEdited: false };
}

function batchRowsData() {
  return Array.from(batchRows.querySelectorAll('.batch-row')).map((row) => ({
    id: Number(row.dataset.id),
    name: row.querySelector('.batch-name')?.value ?? '',
    backer: row.querySelector('.batch-price')?.value ?? '',
    discount: row.querySelector('.batch-discount')?.value ?? '',
    amount: row.querySelector('.batch-adj-amount')?.value ?? '',
    ship: row.querySelector('.batch-adj-ship')?.value ?? '',
    tax: row.querySelector('.batch-adj-tax')?.value ?? '',
    mintedTotal: row.querySelector('.batch-adj-minted-total')?.value ?? '',
    taxEdited: row.dataset.taxEdited === '1',
    useTax: row.querySelector('.batch-adj-use-tax')?.checked ?? true,
    amountEdited: row.dataset.amountEdited === '1'
  }));
}

function saveBatchDraft(rows = batchRowsData()) {
  try {
    localStorage.setItem(STORAGE_KEYS.batchDraft, JSON.stringify(rows.map((rowData) => ({
      id: rowData.id,
      name: rowData.name ?? '',
      backer: rowData.backer ?? '',
      discount: rowData.discount ?? '',
      amount: rowData.amount ?? '',
      ship: rowData.ship ?? '',
      tax: rowData.tax ?? '',
      mintedTotal: rowData.mintedTotal ?? '',
      taxEdited: rowData.taxEdited === true,
      useTax: rowData.useTax !== false,
      amountEdited: rowData.amountEdited === true
    }))));
  } catch (_) {}
}

function loadBatchDraft() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.batchDraft);
    if (!raw) return null;

    const savedRows = JSON.parse(raw);
    if (!Array.isArray(savedRows) || savedRows.length === 0) {
      throw new Error('Invalid Batch draft');
    }

    const usedIds = new Set();
    const rows = savedRows.map((rowData, index) => {
      if (!rowData || typeof rowData !== 'object' || Array.isArray(rowData)) {
        throw new Error('Invalid Batch draft row');
      }

      let id = Number(rowData.id);
      if (!Number.isSafeInteger(id) || id < 1 || usedIds.has(id)) {
        id = index + 1;
        while (usedIds.has(id)) id += 1;
      }
      usedIds.add(id);

      const textValue = (value, maxLength = 64) =>
        typeof value === 'string' ? value.slice(0, maxLength) : '';

      return {
        id,
        name: textValue(rowData.name, 60),
        backer: textValue(rowData.backer),
        discount: textValue(rowData.discount),
        amount: textValue(rowData.amount),
        ship: textValue(rowData.ship),
        tax: textValue(rowData.tax),
        mintedTotal: textValue(rowData.mintedTotal),
        taxEdited: rowData.taxEdited === true,
        useTax: rowData.useTax !== false,
        amountEdited: rowData.amountEdited === true
      };
    });

    batchRowId = rows.reduce((maxId, rowData) => Math.max(maxId, rowData.id), batchRowId);
    return rows;
  } catch (_) {
    safeRemoveStorage(STORAGE_KEYS.batchDraft);
    return null;
  }
}

function getBatchInputValues(row) {
  const priceInput = row.querySelector('.batch-price');
  const discountInput = row.querySelector('.batch-discount');
  const backerRaw = priceInput.value.trim();
  const discountRaw = discountInput.value.trim();
  const normalizedBackerRaw = backerRaw.replace(/,/g, '');
  const backer = Number(normalizedBackerRaw);
  const discount = Number(discountRaw);

  return {
    priceInput,
    discountInput,
    backer,
    discount,
    validBacker: Boolean(backerRaw) &&
      DECIMAL_PATTERN.test(normalizedBackerRaw) &&
      Number.isFinite(backer) &&
      backer >= 0,
    validDiscount: Boolean(discountRaw) &&
      DECIMAL_PATTERN.test(discountRaw) &&
      Number.isFinite(discount) &&
      discount >= 0 &&
      discount <= 100
  };
}



function formatBatchPrice(input) {
  const raw = input.value.trim().replace(/,/g, '');
  if (!raw || !DECIMAL_PATTERN.test(raw)) return;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return;
  input.value = priceFormatter.format(value);
}

function setBatchFieldError(input, errorElement, message, { shake = false } = {}) {
  const hasError = Boolean(message);
  input.setAttribute('aria-invalid', hasError ? 'true' : 'false');
  errorElement.textContent = message;
  input.closest('.batch-field')?.classList.toggle('invalid', hasError);
  setInputMotionError(input, hasError, { shake });
}

function clampBatchDiscount(input) {
  const raw = input.value.trim();
  const value = Number(raw);
  if (!raw || !Number.isFinite(value)) return '';
  if (value > 100) {
    input.value = '100';
    return 'Discount capped at 100%.';
  }
  if (value < 0) {
    input.value = '0';
    return 'Discount raised to 0%.';
  }
  return '';
}

function validateBatchRow(row, { showErrors = false, shakeErrors = false } = {}) {
  const values = getBatchInputValues(row);
  const priceError = values.validBacker
    ? ''
    : 'Enter a valid price from $0.00 with up to 2 decimals.';
  const discountError = values.validDiscount
    ? ''
    : 'Enter a discount from 0% to 100%, with up to 2 decimals.';
  const priceErrorElement = row.querySelector('.batch-error');
  const discountErrorElement = row.querySelector('.batch-discount-error');

  setBatchFieldError(
    values.priceInput,
    priceErrorElement,
    showErrors || values.priceInput.value ? priceError : '',
    { shake: shakeErrors }
  );
  setBatchFieldError(
    values.discountInput,
    discountErrorElement,
    showErrors || values.discountInput.value ? discountError : '',
    { shake: shakeErrors }
  );

  return values.validBacker && values.validDiscount ? values : null;
}

function renderBatchRows(rows) {
  batchRows.replaceChildren();

  const adjField = (label, input, extra = '') =>
    '<div class="batch-adj-field"><div class="batch-adj-label"><span>' + label + '</span>' + extra + '</div>' +
    '<span class="input-wrap"><span class="prefix" aria-hidden="true">$</span>' + input + '</span></div>';

  rows.forEach((rowData) => {
    const row = document.createElement('div');
    row.className = 'batch-row';
    row.dataset.id = String(rowData.id ?? ++batchRowId);
    row.dataset.amountEdited = rowData.amountEdited ? '1' : '';

    // Static markup only; values are assigned through .value below.
    row.innerHTML =
      '<div class="batch-card-name"><label><span>Card name</span>' +
      '<input class="batch-name" type="text" maxlength="60" autocomplete="off" placeholder="e.g. Standard" aria-label="Card name"></label></div>' +
      '<div class="batch-row-main">' +
        '<div class="batch-field"><span class="batch-cell-label">Original price</span>' +
        '<span class="input-wrap"><span class="prefix" aria-hidden="true">$</span>' +
        '<input class="batch-price" type="text" inputmode="decimal" autocomplete="off" placeholder="0.00" aria-label="Original price"></span>' +
        '<small class="error batch-error" role="alert"></small></div>' +
        '<div class="batch-field"><span class="batch-cell-label">Discount</span>' +
        '<span class="input-wrap"><input class="batch-discount" type="number" min="0" max="100" step="0.01" inputmode="decimal" autocomplete="off" placeholder="0.00" aria-label="Discount percentage">' +
        '<span class="suffix" aria-hidden="true">%</span></span>' +
        '<small class="error batch-discount-error" role="alert"></small></div>' +
        '<div class="batch-cell"><span class="batch-cell-label">Discount amount</span><div class="batch-result">$0.00</div></div>' +
        '<div class="batch-cell"><span class="batch-cell-label">Final fee</span><div class="batch-result batch-result-final">$0.00</div></div>' +
        '<button type="button" class="batch-remove" data-action="remove-batch-row" aria-label="Remove row" title="Remove row">×</button>' +
      '</div>' +
      '<div class="batch-adjust">' +
        '<div class="batch-adjust-head"><div><span class="section-kicker">FINANCIAL ADJUSTMENT</span><h3>Minted entry</h3></div>' +
        '<span class="adjustment-target-label">Estimate: ' + taxRate + '%</span></div>' +
        '<div class="batch-adjust-grid">' +
          adjField('Amount (enter in Minted)', '<input class="batch-adj-amount" type="number" min="0" step="0.01" placeholder="0.00" inputmode="decimal" autocomplete="off" aria-label="Amount to enter in Minted">',
            '<button type="button" class="adj-copy-btn" data-copy-from=".batch-adj-amount" aria-label="Copy Amount"><span class="t-text-swap">Copy</span></button>') +
          adjField('Estimated tax', '<input class="batch-adj-tax" type="number" min="0" step="0.01" placeholder="Enter Minted tax" inputmode="decimal" autocomplete="off" aria-label="Enter Minted tax to replace the estimate">',
            '<label class="adj-check">Include Tax: <input class="batch-adj-use-tax" type="checkbox" checked aria-label="Include tax"></label>') +
          adjField('Subtotal', '<input class="batch-adj-subtotal" type="number" min="0" step="0.01" placeholder="0.00" readonly aria-label="Calculated subtotal">') +
          adjField('Shipping Adjustment', '<input class="batch-adj-ship" type="number" min="0" step="0.01" placeholder="0.00" inputmode="decimal" autocomplete="off" aria-label="Shipping adjustment">') +
          adjField('Total Adjustment (estimate)', '<input class="batch-adj-total" type="number" min="0" step="0.01" placeholder="0.00" readonly aria-label="Estimated total adjustment, not final until tax is replaced with Minted tax">',
            '<button type="button" class="adj-copy-btn" data-copy-from=".batch-adj-total" aria-label="Copy Total Adjustment"><span class="t-text-swap">Copy</span></button>') +
          adjField('Total from Minted (optional)', '<input class="batch-adj-minted-total" type="number" min="0" step="0.01" placeholder="Enter Minted total" inputmode="decimal" autocomplete="off" aria-label="Total from Minted, optional">') +
        '</div>' +
        '<p class="adjustment-status batch-adj-total-check" role="status" aria-live="polite"></p>' +
        '<p class="adjustment-status batch-adj-status" role="status" aria-live="polite">Unconfirmed total: tax is an estimate. Replace it with Minted\'s tax before using this total.</p>' +
        '<p class="adjustment-limit-warning batch-adj-limit-warning" role="alert" hidden>Minted won\'t allow a charge of $50,000 or more.</p>' +
      '</div>';

    batchRows.appendChild(row);

    const priceInput = row.querySelector('.batch-price');
    const discountInputForRow = row.querySelector('.batch-discount');
    const amountInput = row.querySelector('.batch-adj-amount');
    const shipInput = row.querySelector('.batch-adj-ship');
    const taxInput = row.querySelector('.batch-adj-tax');
    const mintedTotalInput = row.querySelector('.batch-adj-minted-total');
    const useTaxInput = row.querySelector('.batch-adj-use-tax');
    priceInput.value = rowData.backer ?? '';
    discountInputForRow.value = rowData.discount ?? '';
    amountInput.value = rowData.amount ?? '';
    shipInput.value = rowData.ship ?? '';
    taxInput.value = rowData.tax ?? '';
    mintedTotalInput.value = rowData.mintedTotal ?? '';
    row.dataset.taxEdited = rowData.taxEdited ? '1' : '';
    useTaxInput.checked = rowData.useTax !== false;
    const nameInput = row.querySelector('.batch-name');
    nameInput.value = rowData.name ?? '';
    nameInput.addEventListener('input', () => calculateBatch());

    priceInput.addEventListener('focus', () => {
      priceInput.value = priceInput.value.replace(/,/g, '');
    });

    priceInput.addEventListener('input', () => {
      row.dataset.amountEdited = '';
      row.dataset.taxEdited = '';
      calculateBatch();
    });

    priceInput.addEventListener('blur', () => {
      formatBatchPrice(priceInput);
      validateBatchRow(row, { showErrors: true, shakeErrors: true });
    });

    priceInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        discountInputForRow.focus();
      }
    });

    discountInputForRow.addEventListener('input', () => {
      row.dataset.amountEdited = '';
      row.dataset.taxEdited = '';
      const boundMessage = clampBatchDiscount(discountInputForRow);
      calculateBatch();
      if (boundMessage) {
        setBatchFieldError(discountInputForRow, row.querySelector('.batch-discount-error'), boundMessage);
      }
    });

    discountInputForRow.addEventListener('blur', () => {
      validateBatchRow(row, { showErrors: true, shakeErrors: true });
    });

    discountInputForRow.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        const next = row.nextElementSibling?.querySelector('.batch-price');
        if (next) next.focus();
        else calculateBatch();
      }
    });

    amountInput.addEventListener('input', () => {
      row.dataset.amountEdited = '1';
      row.dataset.taxEdited = '';
      calculateBatch();
    });
    amountInput.addEventListener('blur', () => {
      calculateBatch();
      const value = readAdjustmentField(amountInput);
      setInputMotionError(amountInput, !value.ok, { shake: true });
    });
    taxInput.addEventListener('input', () => {
      row.dataset.taxEdited = '1';
      calculateBatch();
    });
    taxInput.addEventListener('blur', () => {
      if (!taxInput.value.trim()) row.dataset.taxEdited = '';
      else {
        const value = readAdjustmentField(taxInput);
        if (value.ok) taxInput.value = (Math.round(value.value * 100) / 100).toFixed(2);
      }
      calculateBatch();
      const value = readAdjustmentField(taxInput);
      setInputMotionError(taxInput, useTaxInput.checked && row.dataset.taxEdited === '1' && !value.ok, { shake: true });
    });
    useTaxInput.addEventListener('change', () => {
      row.dataset.taxEdited = '';
      calculateBatch();
    });
    shipInput.addEventListener('input', () => calculateBatch());
    shipInput.addEventListener('blur', () => {
      calculateBatch();
      const value = readAdjustmentField(shipInput);
      setInputMotionError(shipInput, !value.ok, { shake: true });
    });
    mintedTotalInput.addEventListener('input', () => calculateBatch());
    mintedTotalInput.addEventListener('blur', () => {
      const value = readAdjustmentField(mintedTotalInput);
      if (!value.empty && value.ok) mintedTotalInput.value = (Math.round(value.value * 100) / 100).toFixed(2);
      calculateBatch();
      setInputMotionError(mintedTotalInput, !value.ok, { shake: true });
    });
  });

  calculateBatch();
}

function calculateBatch() {
  const rows = Array.from(batchRows.querySelectorAll('.batch-row'));
  const results = [];
  let invalidCount = 0;

  rows.forEach((row, index) => {
    const priceInput = row.querySelector('.batch-price');
    const discountInput = row.querySelector('.batch-discount');
    const amountInput = row.querySelector('.batch-adj-amount');
    const [discountBox, finalBox] = row.querySelectorAll('.batch-result');
    const hasAnyInput = Boolean(priceInput.value.trim() || discountInput.value.trim());

    const clearRow = () => {
      cancelDigitDisplay(discountBox, '$0.00');
      cancelDigitDisplay(finalBox, '$0.00');
      amountInput.value = '';
      row.dataset.amountEdited = '';
      applyBatchAdjustment(row, null);
    };

    if (!hasAnyInput) {
      setBatchFieldError(priceInput, row.querySelector('.batch-error'), '');
      setBatchFieldError(discountInput, row.querySelector('.batch-discount-error'), '');
      clearRow();
      return;
    }

    const values = validateBatchRow(row, { showErrors: true });
    if (!values) {
      invalidCount += 1;
      clearRow();
      return;
    }

    try {
      const resultData = calculateFee(values.backer, values.discount);
      setDigitDisplay(discountBox, money(resultData.discountAmount));
      setDigitDisplay(finalBox, money(resultData.discountedPrice));
      if (row.dataset.amountEdited !== '1') amountInput.value = resultData.discountedPrice.toFixed(2);
      const adjustment = applyBatchAdjustment(row, resultData);
      const typedName = row.querySelector('.batch-name').value.trim();
      results.push({
        rowId: Number(row.dataset.id),
        name: typedName || 'Card ' + (index + 1),
        named: Boolean(typedName),
        data: resultData,
        adjustment,
        includesLocalTaxes: row.querySelector('.batch-adj-use-tax')?.checked !== false
      });
    } catch (error) {
      console.error('Batch calculation failed:', error);
      invalidCount += 1;
      clearRow();
    }
  });

  updateBatchNote(results);
  batchResults = results;
  batchStatus.textContent = invalidCount
    ? results.length + ' calculated · ' + invalidCount + ' row' + (invalidCount === 1 ? '' : 's') + ' need attention.'
    : (results.length
      ? results.length + ' row' + (results.length === 1 ? '' : 's') + ' calculated.'
      : 'Enter details in at least one row.');

  document.dispatchEvent(new Event('backerfee:updated'));
  saveBatchDraft();
  return results;
}

function buildBatchNote(items) {
  if (!items.length) return '';

  const quoted = items.map((item) => '"' + item.name + '"');
  const names = quoted.length > 1
    ? quoted.slice(0, -1).join(', ') + ' and ' + quoted[quoted.length - 1]
    : quoted[0];
  const sameFee = new Set(items.map((item) => item.feeCents)).size === 1;
  const feeText = sameFee ? ' of ' + money(items[0].feeCents / 100) : '';
  const allIncludeTax = items.every((item) => item.includesLocalTaxes !== false);
  const noneIncludeTax = items.every((item) => item.includesLocalTaxes === false);
  const mixedTaxTreatment = !allIncludeTax && !noneIncludeTax;
  const taxText = allIncludeTax
    ? 'including local taxes.'
    : (noneIncludeTax
      ? 'with local taxes excluded.'
      : 'with tax treatment indicated for each card below.');
  const lines = items.map((item) => '"' + item.name + '" cards: ' + money(item.feeCents / 100) +
    (mixedTaxTreatment ? (item.includesLocalTaxes === false ? ' (local taxes excluded)' : ' (local taxes included)') : ''));

  return 'Please note that adding printing on the back of the ' + names + ' cards incurs an additional fee' +
    feeText + ' per card, based on the quantity you\'ve purchased, ' + taxText + '\n\n' +
    'For the cost of back-of-card printing:\n' + lines.join('\n') + '\n\n' +
    'If you\'d like to continue with back-of-card printing, please request a change and leave a note approving the fee. ' +
    'If you\'re happy with your card as-is and would no longer like printing on the back of your card, simply approve your design for print.';
}

function getBatchCustomerNoteBlockers(results) {
  const rows = Array.from(batchRows.querySelectorAll('.batch-row'));
  const blockers = [];

  for (const item of results) {
    const row = rows.find((candidate) => Number(candidate.dataset.id) === item.rowId);
    if (!item.adjustment || !row) {
      blockers.push({ name: item.name || 'Unnamed row', reason: 'valid adjustment values' });
      continue;
    }

    const taxInput = row.querySelector('.batch-adj-tax');
    const mintedTotalInput = row.querySelector('.batch-adj-minted-total');
    const useTaxInput = row.querySelector('.batch-adj-use-tax');
    const mintedTotalStatus = row.querySelector('.batch-adj-total-check');
    const tax = readAdjustmentField(taxInput);
    const mintedTotal = readAdjustmentField(mintedTotalInput);
    const totalMatches = !mintedTotal.empty && mintedTotal.ok &&
      Number.isSafeInteger(item.adjustment.totalCents) &&
      Math.round(mintedTotal.value * 100) === item.adjustment.totalCents &&
      mintedTotalStatus.textContent.trim() === 'Matches Minted';

    if (useTaxInput.checked &&
        (row.dataset.taxEdited !== '1' || tax.empty || !tax.ok)) {
      blockers.push({ name: item.name, reason: "Minted's tax and a matching Total from Minted" });
    } else if (!totalMatches) {
      blockers.push({ name: item.name, reason: 'a matching Total from Minted' });
    }
  }

  return blockers;
}

function areBatchCustomerNotesReady(results) {
  return results.length > 0 && getBatchCustomerNoteBlockers(results).length === 0 && batchRowsData().filter(r=>r.backer.trim()||r.discount.trim()||r.name.trim()).length===results.length;
}

function updateBatchNoteCopyState(results) {
  const blockers = getBatchCustomerNoteBlockers(results);
  const ready = areBatchCustomerNotesReady(results);
  copyAllNotesBtn.disabled = !ready;
  batchNoteGuard.hidden = !results.length || ready;
  batchNoteGuard.textContent = ready ? '' :
    'Before copying, ' + blockers.map((blocker) =>
      '“' + blocker.name + '” needs ' + blocker.reason
    ).join('; ') + '.';
}

function updateBatchNote(results) {
  const missing = results.filter((item) => !item.named).length;

  document.querySelectorAll('.batch-row').forEach((row) => {
    const input = row.querySelector('.batch-name');
    const hasResult = results.some((item) => item.rowId === Number(row.dataset.id));
    input.classList.toggle('needs-name', hasResult && !input.value.trim());
  });
  batchNoteState.classList.toggle('is-warning', missing > 0);

  if (!results.length) {
    batchNoteText.value = '';
    batchNoteState.textContent = 'Waiting for valid details';
    fitNote(batchNoteText);
    updateBatchNoteCopyState(results);
    return;
  }

  batchNoteText.value = buildBatchNote(results.map(({ name, data, adjustment, includesLocalTaxes }) => ({
    name,
    feeCents: adjustment ? adjustment.totalCents : Math.round(data.discountedPrice * 100),
    includesLocalTaxes
  })));
  batchNoteState.textContent = missing
    ? missing + ' card name' + (missing === 1 ? '' : 's') + ' missing'
    : 'Updated automatically';
  fitNote(batchNoteText);
  updateBatchNoteCopyState(results);
}

async function copyAllNotes() {
  const notes = batchNoteText.value;
  if (!notes.trim()) return;
  if (!areBatchCustomerNotesReady(batchResults)) {
    updateBatchNoteCopyState(batchResults);
    batchStatus.textContent = "Enter Minted's tax and total in every calculated row, then confirm Matches Minted before copying notes.";
    return;
  }

  try {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard API unavailable');
    await navigator.clipboard.writeText(notes);
  } catch (_) {
    if (!fallbackCopy(notes)) {
      copyAllNotesBtn.focus();
      batchStatus.textContent = 'Clipboard unavailable — note was not copied.';
      return;
    }
  }

  flashCopyButton(copyAllNotesBtn, '✓ Copied');
  batchStatus.textContent = 'Customer note copied.';
}

function removeBatchRow(row) {
  row.remove();
  if (!batchRows.querySelector('.batch-row')) {
    renderBatchRows([createEmptyBatchRow()]);
  }
  calculateBatch();
}

function replayPanelReveal(panel) {
  if (!panel || prefersReducedMotion()) return;
  panel.dataset.open = 'false';
  void panel.offsetHeight;
  panel.dataset.open = 'true';
}

function setMode(mode) {
  const nextMode = mode === 'batch' ? 'batch' : 'single';
  const modeChanged = currentMode !== nextMode;
  currentMode = nextMode;
  const isBatch = currentMode === 'batch';

  modeSingleBtn.setAttribute('aria-selected', isBatch ? 'false' : 'true');
  modeBatchBtn.setAttribute('aria-selected', isBatch ? 'true' : 'false');
  modeSingleBtn.classList.toggle('active', !isBatch);
  modeBatchBtn.classList.toggle('active', isBatch);
  dashboardCard?.classList.toggle('batch-mode', isBatch);

  document.querySelectorAll('.single-only').forEach((element) => {
    element.hidden = isBatch;
  });
  batchPanel.hidden = !isBatch;
  form.classList.toggle('batch-mode', isBatch);

  if (isBatch && !batchRows.querySelector('.batch-row')) {
    renderBatchRows([createEmptyBatchRow(), createEmptyBatchRow()]);
  }
  if (!isBatch) {
    batchStatus.textContent = '';
    copyAllNotesBtn.disabled = true;
  }

  if (isBatch) {
    batchRows.querySelectorAll('.batch-price').forEach(formatBatchPrice);
    calculateBatch();
  }

  if (!isBatch) fitNote(noteText);
  if (isBatch) fitNote(batchNoteText);
  if (modeChanged) replayPanelReveal(dashboardCard);
}

function showResetUndoToast() {
  const snapshot = lastResetSnapshot;
  if (typeof window.backerFeeShowUndoToast !== 'function') return;

  window.backerFeeShowUndoToast('Reset complete.', 'Undo', () => {
    if (!snapshot) return;

    if (snapshot.mode === 'batch') {
      renderBatchRows(snapshot.rows);
      batchStatus.textContent = 'Reset undone.';
      batchRows.querySelector('.batch-price')?.focus();
      return;
    }

    restoreSingleDraft(snapshot.draft, { persist: true });
    backerInput.focus();
  });
}

function fallbackCopy(text) {
  const helper = document.createElement('textarea');
  helper.value = text;
  helper.setAttribute('readonly', '');
  helper.setAttribute('aria-hidden', 'true');
  helper.style.position = 'fixed';
  helper.style.left = '-9999px';
  helper.style.top = '0';
  document.body.appendChild(helper);
  helper.focus();
  helper.select();

  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch (_) {
    copied = false;
  }

  helper.remove();
  return copied;
}

function setCopyButtonText(button, nextText) {
  const label = button.querySelector('.t-text-swap');
  if (!label) {
    button.textContent = nextText;
    return;
  }

  const pending = textSwapTimers.get(label);
  if (pending) window.clearTimeout(pending);
  label.classList.remove('is-exit', 'is-enter-start');
  if (label.textContent === nextText) return;
  if (prefersReducedMotion()) {
    label.textContent = nextText;
    return;
  }

  label.classList.add('is-exit');
  const duration = motionMilliseconds('--text-swap-dur', 150);
  const timer = window.setTimeout(() => {
    if (label.isConnected) {
      label.textContent = nextText;
      label.classList.remove('is-exit');
      label.classList.add('is-enter-start');
      void label.offsetHeight;
      label.classList.remove('is-enter-start');
    }
    textSwapTimers.delete(label);
  }, duration);
  textSwapTimers.set(label, timer);
}

function restoreCopyButton() {
  if (copyFeedbackTimer) clearTimeout(copyFeedbackTimer);
  copyFeedbackTimer = null;
  setCopyButtonText(copyBtn, 'Copy Note');
  copyBtn.classList.remove('is-copied');
}

function showCopyFeedback() {
  restoreCopyButton();
  setCopyButtonText(copyBtn, '✓ Copied');
  copyBtn.classList.add('is-copied');
  copyFeedbackTimer = window.setTimeout(() => {
    restoreCopyButton();
  }, 1500);
}

async function copyNote() {
  const text = noteText.value.trim();
  if (!text) {
    copyStatus.textContent = 'Enter valid details to generate a note.';
    return;
  }
  if (!isSingleCustomerNoteReady()) {
    updateSingleNoteCopyState();
    copyStatus.textContent = "Enter Minted's tax and total, then confirm Matches Minted before copying.";
    return;
  }

  try {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard API unavailable');
    await navigator.clipboard.writeText(noteText.value);
    copyStatus.textContent = 'Copied ✓';
    showCopyFeedback();
  } catch (_) {
    if (fallbackCopy(noteText.value)) {
      copyStatus.textContent = 'Copied ✓';
      showCopyFeedback();
    } else {
      noteText.focus();
      noteText.select();
      copyStatus.textContent = 'Clipboard unavailable — note selected. Press Ctrl+C or Cmd+C to copy.';
    }
  }
}

function closeResetConfirmation({ restoreFocus = false } = {}) {
  resetConfirmation.hidden = true;
  resetConfirmation.removeAttribute('role');
  resetConfirmation.removeAttribute('aria-modal');
  resetConfirmation.removeAttribute('aria-labelledby');
  document.body.classList.remove('modal-open');
  document.documentElement.classList.remove('modal-open');
  if (pageShell) pageShell.inert = false;
  resetBtn.setAttribute('aria-expanded', 'false');
  if (restoreFocus) resetBtn.focus();
}

function requestReset() {
  if (!resetConfirmation.hidden) return;
  resetConfirmation.hidden = false;
  resetConfirmation.setAttribute('role', 'dialog');
  resetConfirmation.setAttribute('aria-modal', 'true');
  resetConfirmation.setAttribute('aria-labelledby', 'resetConfirmTitle');
  document.body.classList.add('modal-open');
  document.documentElement.classList.add('modal-open');
  if (pageShell) pageShell.inert = true;
  resetBtn.setAttribute('aria-expanded', 'true');
  cancelResetBtn.focus();
}

function trapResetModalTab(event) {
  const focusable = Array.from(resetConfirmation.querySelectorAll(
    'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )).filter((element) => element.getClientRects().length > 0);
  if (!focusable.length) {
    event.preventDefault();
    resetConfirmation.querySelector('.reset-modal')?.focus();
    return;
  }

  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && (document.activeElement === first || !resetConfirmation.contains(document.activeElement))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (document.activeElement === last || !resetConfirmation.contains(document.activeElement))) {
    event.preventDefault();
    first.focus();
  }
}

function formatBackerInput() {
  const raw = backerInput.value.trim().replace(/,/g, '');
  if (!raw || !DECIMAL_PATTERN.test(raw)) return;

  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return;
  backerInput.value = priceFormatter.format(value);
  saveSettings();
}

function updatePresetState() {
  const current = Number(discountInput.value);
  document.querySelectorAll('.preset-btn').forEach((button) => {
    const selected = Number(button.dataset.discount) === current;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', selected ? 'true' : 'false');
  });
}

form.addEventListener('submit', (event) => event.preventDefault());

resetBtn.addEventListener('click', requestReset);
 [adjAmount, adjShipInput].forEach((el) => {
  el.addEventListener('input', () => {
    if (el === adjAmount) adjTax.dataset.taxEdited = '';
    computeAdjustment();
    if (el === adjShipInput) saveSettings();
  });
});
taxRateInput.addEventListener('input', () => {
  const parsed = parseTaxRate(taxRateInput.value);
  taxRateInput.setAttribute('aria-invalid', parsed === null ? 'true' : 'false');
  taxRateError.textContent = parsed === null
    ? 'Enter a tax rate greater than 0% and no more than 100%.'
    : '';
  if (parsed === null) return;
  taxRate = parsed;
  updateTaxRateLabels();
  computeAdjustment();
  calculateBatch();
  saveSettings();
});
taxRateInput.addEventListener('blur', () => {
  const parsed = parseTaxRate(taxRateInput.value);
  if (parsed === null) {
    taxRate = DEFAULT_TAX_RATE;
    taxRateInput.value = String(DEFAULT_TAX_RATE);
  } else {
    taxRate = parsed;
    taxRateInput.value = String(taxRate);
  }
  taxRateInput.setAttribute('aria-invalid', 'false');
  taxRateError.textContent = '';
  saveSettings();
  updateTaxRateLabels();
  computeAdjustment();
  calculateBatch();
});
adjMintedTotal.addEventListener('input', () => {
  updateMintedTotalComparison(adjMintedTotal, adjMintedTotalCheck, currentAdjustment?.totalCents ?? null);
  updateSingleNoteCopyState();
});
adjMintedTotal.addEventListener('blur', () => {
  const value = readAdjustmentField(adjMintedTotal);
  if (!value.empty && value.ok) adjMintedTotal.value = (Math.round(value.value * 100) / 100).toFixed(2);
  updateMintedTotalComparison(adjMintedTotal, adjMintedTotalCheck, currentAdjustment?.totalCents ?? null);
  updateSingleNoteCopyState();
  setInputMotionError(adjMintedTotal, !value.ok, { shake: true });
});
adjTax.addEventListener('input', () => {
  adjTax.dataset.taxEdited = '1';
  computeAdjustment();
});
adjTax.addEventListener('blur', () => {
  if (!adjTax.value.trim()) adjTax.dataset.taxEdited = '';
  else {
    const value = readAdjustmentField(adjTax);
    if (value.ok) adjTax.value = (Math.round(value.value * 100) / 100).toFixed(2);
  }
  computeAdjustment();
  const value = readAdjustmentField(adjTax);
  setInputMotionError(adjTax, adjUseTaxInput.checked && adjTax.dataset.taxEdited === '1' && !value.ok, { shake: true });
});
adjUseTaxInput.addEventListener('change', () => {
  adjTax.dataset.taxEdited = '';
  computeAdjustment();
  saveSettings();
});
[adjAmount, adjShipInput].forEach((el) => {
  el.addEventListener('blur', () => {
    computeAdjustment();
    const value = readAdjustmentField(el);
    setInputMotionError(el, !value.ok, { shake: true });
  });
});
[adjAmount, adjShipInput].forEach((el) => {
  el.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      computeAdjustment();
    }
  });
});
themeBtn.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  applyTheme(next, { animate: true });
  saveSettings();
});
copyBtn.addEventListener('click', copyNote);
modeSingleBtn.addEventListener('click', () => setMode('single'));
modeBatchBtn.addEventListener('click', () => setMode('batch'));
addBatchRowBtn.addEventListener('click', () => {
  renderBatchRows([...batchRowsData(), createEmptyBatchRow()]);
  batchRows.lastElementChild?.querySelector('.batch-price')?.focus();
});
copyAllNotesBtn.addEventListener('click', copyAllNotes);
batchRows.addEventListener('click', (event) => {
  const removeBtn = event.target.closest('button[data-action="remove-batch-row"]');
  if (!removeBtn) return;
  const row = removeBtn.closest('.batch-row');
  if (row) removeBatchRow(row);
});
cancelResetBtn.addEventListener('click', () => closeResetConfirmation({ restoreFocus: true }));
confirmResetBtn.addEventListener('click', () => {
  resetCalculator({ returnFocusToReset: true });
  closeResetConfirmation({ restoreFocus: true });
});
resetConfirmation.addEventListener('click', (event) => {
  if (event.target === resetConfirmation) closeResetConfirmation({ restoreFocus: true });
});

document.querySelectorAll('.preset-btn').forEach((button) => {
  button.addEventListener('click', () => {
    const discount = button.dataset.discount;
    if (!discount) return;

    discountInput.value = discount;
    noteWasEdited = false;
    updatePresetState();
    calculateLive();
    discountInput.focus();
  });
});

saveCustomPresetBtn.addEventListener('click', saveCustomPreset);

customDiscountInput.addEventListener('input', () => {
  validateCustomDiscount();
});

customDiscountInput.addEventListener('blur', () => {
  validateCustomDiscount({ shake: true });
});

customDiscountInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    saveCustomPreset();
  }
});

backerInput.addEventListener('focus', () => {
  if (backerInput.value.includes(',')) {
    backerInput.value = backerInput.value.replace(/,/g, '');
  }
});

backerInput.addEventListener('input', () => {
  noteWasEdited = false;
  calculateLive();
  copyStatus.textContent = '';
  restoreCopyButton();
});

backerInput.addEventListener('blur', () => {
  formatBackerInput();
  validate({ showErrors: true, shakeErrors: true });
});

backerInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    discountInput.focus();
  }
});

discountInput.addEventListener('input', () => {
  noteWasEdited = false;
  updatePresetState();
  calculateLive();
  copyStatus.textContent = '';
  restoreCopyButton();
});

discountInput.addEventListener('blur', () => {
  validate({ showErrors: true, shakeErrors: true });
});

discountInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    if (calculated) copyNote();
  }
});

noteText.addEventListener('input', () => {
  noteWasEdited = true;
  updateSingleNoteCopyState();
  copyStatus.textContent = '';
  restoreCopyButton();
  noteEmpty?.setAttribute('aria-hidden', noteText.value.trim() ? 'true' : 'false');
  saveSettings();
  fitNote(noteText);
});

document.addEventListener('keydown', (event) => {
  if (!resetConfirmation.hidden) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeResetConfirmation({ restoreFocus: true });
      return;
    }
    if (event.key === 'Tab') {
      trapResetModalTab(event);
      return;
    }
    return;
  }

  if (event.key === 'Escape') {
    const tools = document.getElementById('v3Tools');
    if (tools?.open && tools.contains(document.activeElement)) { event.preventDefault(); tools.open=false; tools.querySelector('summary').focus(); return; }
    event.preventDefault();
    requestReset();
    return;
  }

  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault();
    if (currentMode === 'batch') copyAllNotes();
    else copyNote();
  }
});


function flashCopyButton(button, text, ok = true) {
  if (!button.dataset.label) {
    button.dataset.label = button.querySelector('.t-text-swap')?.textContent ?? button.textContent;
  }
  setCopyButtonText(button, text);
  button.classList.toggle('is-copied', ok);
  const pending = copyFeedbackTimers.get(button);
  if (pending) window.clearTimeout(pending);
  const timer = window.setTimeout(() => {
    setCopyButtonText(button, button.dataset.label);
    button.classList.remove('is-copied');
    copyFeedbackTimers.delete(button);
  }, 1200);
  copyFeedbackTimers.set(button, timer);
}

document.addEventListener('click', async (event) => {
  const button = event.target.closest('.adj-copy-btn');
  if (!button) return;

  // In Batch, look inside this row only; in Single, look in the whole page.
  const scope = button.closest('.batch-adjust') || document;
  const value = scope.querySelector(button.dataset.copyFrom)?.value.trim();
  if (!value) {
    flashCopyButton(button, 'Empty', false);
    return;
  }

  try {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard API unavailable');
    await navigator.clipboard.writeText(value);
  } catch (_) {
    if (!fallbackCopy(value)) {
      flashCopyButton(button, 'Failed', false);
      return;
    }
  }
  flashCopyButton(button, 'Copied ✓');
});

loadSettings();
const urlApplied = applyUrlParams();
renderCustomPreset();
updatePresetState();
renderBatchRows(loadBatchDraft() ?? [createEmptyBatchRow(), createEmptyBatchRow()]);
setMode('single');
calculateBatch();

if (backerInput.value && discountInput.value) {
  noteWasEdited = false;
  calculateLive();
}


// Install draft autosave only after the app's own listeners and startup calculation exist.
initializeSingleDraftPersistence();

 // V3 productivity tools: use existing calculation and copy guards.
const v3Key = 'backerfee-v3-tools';
let v3 = { compact:false, hideMascot:true, presets:[], templates:[], history:[], mode:'single' };
try {
  const stored = JSON.parse(localStorage.getItem(v3Key) || '{}');
  if (stored && typeof stored === 'object') {
    Object.assign(v3, normalizePreferences(stored));
    if (Array.isArray(stored.history)) v3.history = stored.history.filter(x=>x && typeof x.at==='string' && x.draft && typeof x.draft==='object').slice(0,100);
  }
} catch {}
const v3Save = () => { try { localStorage.setItem(v3Key, JSON.stringify(v3)); } catch { v3Status.textContent = 'Local storage unavailable.'; } };
const v3El = id => document.getElementById(id);
const v3Status = v3El('v3Status');
const v3Say = message => { v3Status.textContent = message; };
function v3Options(select, items, label) {
  select.replaceChildren(new Option(label,''));
  items.forEach((item,i) => select.add(new Option(String(item.name || item),String(i))));
}
function v3Render() {
  document.documentElement.classList.toggle('v3-compact',v3.compact);
  document.documentElement.classList.toggle('v3-hide-mascot',v3.hideMascot);
  v3El('v3MascotPreview').hidden = v3.hideMascot;
  v3El('v3Compact').checked = v3.compact;
  v3El('v3Mascot').checked = v3.hideMascot;
  v3Options(v3El('v3Presets'),v3.presets.map(x=>x+'%'),'Saved discounts');
  v3Options(v3El('v3Templates'),v3.templates,'Saved note templates');
  v3History();
}
function v3History() {
  const query = v3El('v3Search').value.toLowerCase();
  const select = v3El('v3History');
  select.replaceChildren(new Option('Saved calculations',''));
  v3.history.forEach((entry,i) => {
    const label = new Date(entry.at).toLocaleString()+' · $'+entry.draft?.backer+' · '+entry.draft?.discount+'%';
    if (label.toLowerCase().includes(query)) select.add(new Option(label,String(i)));
  });
}
function v3Apply(el,value) { el.value = value; el.dispatchEvent(new Event('input',{bubbles:true})); }

function v4ShowImport(rows){
 const hints=rows.map((row,i)=>[row.tax!==undefined?'Tax ('click',()=>{
  const lines = v3El('v3Paste').value.trim().split(/\r?\n/).filter(x=>x.trim());
  const rows = lines.map(parseFinancialLine);
  if (!lines.length || lines.length>100 || rows.some(x=>!x)) return v3Say('Use price, discount or card name, price, discount (one row per line; up to 100).');
  if (currentMode==='single' && rows.length===1) {
    v4ApplySingle(rows[0]);
  } else {
    const existing = batchRowsData().filter(row=>row.backer || row.discount || row.name);
    if (existing.length+rows.length>100) return v3Say('Batch limit: 100 rows.');
    setMode('batch');
    renderBatchRows([...existing,...rows.map(({tax,mintedTotal,ship,...row})=>({...createEmptyBatchRow(),...row,ship:ship??''}))]);
    calculateBatch();
  }
  v3.mode=currentMode; v3Save();
  v3El('v3Paste').value=''; v3Say('Imported '+rows.length+' calculation(s). Confirm tax and total in Minted.');
  v4ShowImport(rows);
});
backerInput.addEventListener('paste',event=>{
  const row=parseFinancialLine(event.clipboardData?.getData('text')||'');
  if (!row || row.name) return;
  event.preventDefault(); v4ApplySingle(row);
});
v3El('v3Compact').addEventListener('change',e=>{v3.compact=e.target.checked;v3Save();v3Render();});
v3El('v3Mascot').addEventListener('change',e=>{v3.hideMascot=e.target.checked;v3Save();v3Render();});
v3El('v3SavePreset').addEventListener('click',()=>{
  const raw=discountInput.value.trim(), n=Number(raw);
  if (!raw || !DECIMAL_PATTERN.test(raw) || n<0 || n>100) return v3Say('Enter a valid single-mode discount first.');
  if (!v3.presets.includes(n) && v3.presets.length<30) v3.presets.push(n);
  v3Save();v3Render();v3Say('Discount saved.');
});
v3El('v3Presets').addEventListener('change',e=>{
  if (e.target.value!=='') {setMode('single');v3.mode='single';v3Save();v3Apply(discountInput,String(v3.presets[Number(e.target.value)]));}
});
v3El('v3DeletePreset').addEventListener('click',()=>{
  const i=v3El('v3Presets').value;if(i==='')return;v3.presets.splice(Number(i),1);v3Save();v3Render();
});
v3El('v3SaveTemplate').addEventListener('click',()=>{
  const name=v3El('v3TemplateName').value.trim(), body=v3El('v3TemplateBody').value.trim();
  if (!name || !body.includes('{fee}') || !body.includes('{taxStatement}')) return v3Say('Template requires a name, {fee}, and {taxStatement}.');
  const index=v3.templates.findIndex(x=>x.name===name);
  if(index>=0)v3.templates[index]={name,body};else if(v3.templates.length<30)v3.templates.push({name,body});
  v3Save();v3Render();v3Say('Template saved.');
});
v3El('v3Templates').addEventListener('change',e=>{
  const t=v3.templates[Number(e.target.value)];if(e.target.value===''||!t)return;
  v3El('v3TemplateName').value=t.name;v3El('v3TemplateBody').value=t.body;
});
v3El('v3ApplyTemplate').addEventListener('click',()=>{
  if(currentMode!=='single'||!isSingleCustomerNoteReady())return v3Say('Confirm single-mode Minted tax and total first.');
  const body=v3El('v3TemplateBody').value;
  if(!body.includes('{fee}')||!body.includes('{taxStatement}'))return v3Say('Template must contain fee and tax statement.');
  const statement=adjUseTaxInput.checked?'This fee includes your '+calculated.discount+'% discount and any local taxes.':'This fee reflects your '+calculated.discount+'% discount; local taxes are excluded.';
  v3Apply(noteText,body.replaceAll('{fee}',money(noteFee(calculated))).replaceAll('{discount}',String(calculated.discount)).replaceAll('{taxStatement}',statement));
  v3Say('Template applied. Review before copying.');
});
v3El('v3DeleteTemplate').addEventListener('click',()=>{const i=v3El('v3Templates').value;if(i==='')return;v3.templates.splice(Number(i),1);v3El('v3TemplateName').value='';v3El('v3TemplateBody').value='';v3Save();v3Render();});
v3El('v3SaveHistory').addEventListener('click',()=>{
  if(currentMode!=='single'||!isSingleCustomerNoteReady())return v3Say('Only confirmed single calculations can be saved.');
  v3.history.unshift({at:new Date().toISOString(),draft:readSingleDraftValues()});v3.history=v3.history.slice(0,100);v3Save();v3History();v3Say('Calculation saved locally.');
});
v3El('v3Search').addEventListener('input',v3History);
v3El('v3RestoreHistory').addEventListener('click',()=>{const i=v3El('v3History').value;if(i==='')return;setMode('single');v3.mode='single';v3Save();restoreSingleDraft(v3.history[Number(i)].draft,{persist:true});v3Say('Restored. Recheck the order in Minted.');});
v3El('v3DeleteHistory').addEventListener('click',()=>{const i=v3El('v3History').value;if(i==='')return;v3.history.splice(Number(i),1);v3Save();v3History();});
v3El('v3Export').addEventListener('click',()=>{
  const csv=[['Date','Price','Discount','Amount','Tax','Shipping','Minted total'],...v3.history.map(({at,draft:d})=>[at,d.backer,d.discount,d.adjAmount,d.adjTax,d.adjShip,d.adjMintedTotal])].map(row=>row.map(value=>'"'+String(value??'').replace(/^[=+\-@\t\r]/,"'$&").replaceAll('"','""')+'"').join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download='backerfee-history.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
let v3CopyIndex=0, v3CopySignature='';
v3El('v3QuickCopy').addEventListener('click',async()=>{
  if(currentMode!=='single'||!isSingleCustomerNoteReady())return v3Say('Confirm single-mode Minted tax and total before Quick Copy.');
  const values=[adjAmount.value,adjTax.value,adjTotal.value,noteText.value], labels=['Amount','Tax','Total','Note'];
  const signature=JSON.stringify(values);if(signature!==v3CopySignature){v3CopyIndex=0;v3CopySignature=signature;}
  const i=v3CopyIndex;
  try{await navigator.clipboard.writeText(values[i]);}catch{if(!fallbackCopy(values[i]))return v3Say('Clipboard unavailable.');}
  v3CopyIndex=(i+1)%values.length;v3Say(labels[i]+' copied. Next: '+labels[v3CopyIndex]+'.');
});
document.addEventListener('keydown',e=>{
  if(!e.altKey||e.ctrlKey||e.metaKey||e.repeat||!resetConfirmation.hidden)return;
  if(e.defaultPrevented||e.shiftKey||e.isComposing)return;
  const action=Object.keys(w32Keys).find(k=>'Key'+w32Keys[k]===e.code);
  if(!action)return;
  if(action==='paste'){e.preventDefault();v3El('v3Tools').open=true;v3El('v3Paste').focus();}
  if(action==='copy'){e.preventDefault();v3El('v3QuickCopy').click();}
  if(action==='undo'&&!w32('w32Undo').disabled){e.preventDefault();w32('w32Undo').click();}
  if(action==='redo'&&!w32('w32Redo').disabled){e.preventDefault();w32('w32Redo').click();}
});
for(const btn of [modeSingleBtn,modeBatchBtn])btn.addEventListener('click',()=>{v3.mode=currentMode;v3Save();});
if(v3.mode==='batch'&&!urlApplied)setMode('batch');
v3Render();

 // Preference-only backup: never exports order drafts, history or customer notes.
v3El('v31Backup').addEventListener('click',()=>{
  const data={format:'backerfee-preferences',version:1,preferences:normalizePreferences(v3),theme:document.documentElement.dataset.theme,taxRate:String(taxRate),customDiscount:customDiscountPreset};
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download='backerfee-preferences.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  v3Say('Preferences exported. No calculation history or drafts included.');
});
v3El('v31Restore').addEventListener('change',async e=>{
  const file=e.target.files?.[0];e.target.value='';if(!file)return;
  try{
    if(file.size>300000)throw new RangeError('Backup too large');
    const backup=readBackup(await file.text());
    if(!window.confirm('Replace saved preferences and templates? Current calculations and history will remain.'))return;
    Object.assign(v3,backup.preferences);
    if(backup.theme)applyTheme(backup.theme);
    // Restore the rate only if it will not silently change an active calculation.
    if(backup.rate && !calculated && !batchResults.length){taxRate=Number(backup.rate);taxRateInput.value=backup.rate;updateTaxRateLabels();}
    if(backup.customDiscount!==null){customDiscountPreset=backup.customDiscount;renderCustomPreset();}
    v3Save();saveSettings();v3Render();v3Say('Preferences restored. Active calculations and history were preserved.');
  }catch{v3Say('Invalid backup file. No preferences were changed.');}
});
v3El('v31OpenTools').addEventListener('click',()=>{
  v3El('v3Tools').open=true;v3El('v3Paste').focus();
});
const modeTabs=[modeSingleBtn,modeBatchBtn];
function syncModeTabFocus(){for(const tab of modeTabs)tab.tabIndex=tab.getAttribute('aria-selected')==='true'?0:-1;}
for(const tab of modeTabs){
  tab.addEventListener('click',syncModeTabFocus);
  tab.addEventListener('keydown',e=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
    e.preventDefault();const next=e.key==='Home'?modeTabs[0]:e.key==='End'?modeTabs[1]:modeTabs[1-modeTabs.indexOf(tab)];
    next.click();next.focus();
  });
}
new MutationObserver(syncModeTabFocus).observe(modeSingleBtn,{attributes:true,attributeFilter:['aria-selected']});
syncModeTabFocus();

/* V3.2 workflow controls: only existing confirmation predicates authorize completion. */
const w32=id=>document.getElementById(id);
const w32Key='backerfee-workflow-v1';
let w32Records=[];
try{const data=JSON.parse(localStorage.getItem(w32Key)||'[]');if(Array.isArray(data))w32Records=data.filter(r=>r&&typeof r.day==='string'&&Number.isSafeInteger(r.cents)&&r.cents>=0).slice(-2000);}catch{}
const w32Day=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const w32Say=t=>{w32('w32Status').textContent=t;};
const w32Undo=[],w32Redo=[];
const v4OrderKey='backerfee-orders-v1';
let v4Orders=[];try{const saved=JSON.parse(localStorage.getItem(v4OrderKey)||'[]');if(Array.isArray(saved))v4Orders=saved.filter(o=>o&&normalizeOrderReference(o.ref)===o.ref&&['pending','confirmed','completed'].includes(o.status)).slice(0,5000);}catch{}
function v4NextOrders(ref,status){const next=[...v4Orders.filter(o=>o.ref!==ref),{ref,status,at:new Date().toISOString()}];if(next.length>5000)throw new Error('Order limit');return next;}
function v4SaveOrder(ref,status){const next=v4NextOrders(ref,status);localStorage.setItem(v4OrderKey,JSON.stringify(next));v4Orders=next;}
function v4WriteLocal(changes){const previous=new Map([...changes.keys()].map(key=>[key,localStorage.getItem(key)]));try{for(const [key,value] of changes)localStorage.setItem(key,value);}catch(err){for(const [key,value] of previous){try{if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value);}catch{}}throw err;}}
const w33SingleUndo=[],w33SingleRedo=[];
let w33LastSingle=readSingleDraftValues();
let w33Restoring=false;
const w33SingleFields=new Set([backerInput,discountInput,adjAmount,adjShipInput,adjTax,adjMintedTotal,adjUseTaxInput,taxRateInput]);
function w33Capture(){if(w33Restoring||currentMode!=='single')return;const next=readSingleDraftValues();if(JSON.stringify(next)===JSON.stringify(w33LastSingle))return;w33SingleUndo.push(w33LastSingle);if(w33SingleUndo.length>30)w33SingleUndo.shift();w33SingleRedo.length=0;w33LastSingle=next;}
function w33Travel(from,to){if(!from.length)return;to.push(readSingleDraftValues());w33Restoring=true;try{restoreSingleDraft(from.pop(),{persist:true});w33LastSingle=readSingleDraftValues();}finally{w33Restoring=false;}w32Render();}
// Completion is locked to the exact draft until the operator explicitly starts another order.
let w33Recorded='';try{w33Recorded=localStorage.getItem('backerfee-last-completion-v1')||'';}catch{}
function w33Signature(){const normal=v=>Number(String(v??'').replaceAll(',',''))||0;return JSON.stringify(currentMode==='single'?['single',normal(backerInput.value),normal(discountInput.value),currentAdjustment?.amountCents,currentAdjustment?.taxCents,currentAdjustment?.shipCents,adjUseTaxInput.checked]:['batch',...batchResults.map(x=>JSON.stringify([x.data.backerPrice??x.data.originalPrice??batchRowsData().find(r=>r.id===x.rowId)?.backer,x.data.discount??batchRowsData().find(r=>r.id===x.rowId)?.discount,x.adjustment?.amountCents,x.adjustment?.taxCents,x.adjustment?.shipCents,x.includesLocalTaxes])).sort()]);}
function w33AlreadyRecorded(){const raw=w32('v4Ref').value.trim();if(raw){const ref=normalizeOrderReference(raw);return !!ref&&v4Orders.some(o=>o.ref===ref&&o.status==='completed');}return w33Recorded!==''&&w33Recorded===w33Signature();}
const w32Snapshot=()=>({rows:batchRowsData()});
function w32Change(fn){w32Undo.push(w32Snapshot());if(w32Undo.length>30)w32Undo.shift();w32Redo.length=0;fn();w32Render();}
function w32Restore(state){renderBatchRows(state.rows);setMode('batch');v3.mode='batch';v3Save();w32Render();}
function w32Travel(from,to){if(!from.length)return;to.push(w32Snapshot());w32Restore(from.pop());}
function w32BatchReady(){return areBatchCustomerNotesReady(batchResults) && batchRowsData().filter(r=>r.backer.trim()||r.discount.trim()||r.name.trim()).length===batchResults.length;}
function w32Ready(item){return item&&getBatchCustomerNoteBlockers([item]).length===0;}
function w32Render(){
 const stats=dailySummary(w32Records,w32Day());
 w32('w32Count').textContent=String(stats.count);w32('w32Total').textContent=money(stats.cents/100);
 const ready=currentMode==='single'?isSingleCustomerNoteReady():w32BatchReady();
 w32('w32Guide').textContent=ready?'Confirmed — review the note and record completion.':(currentMode==='single'?!calculated:!batchResults.length)?'1. Enter original price and discount.':'2. Enter actual Minted tax (if included) and matching total.';
 w32('w32Complete').disabled=!ready||w33AlreadyRecorded()||!!w32('v4Ref').value.trim()&&!normalizeOrderReference(w32('v4Ref').value);
 v4RenderOrders();
 w32('w33NewOrder').hidden=!!w32('v4Ref').value.trim()||!w33AlreadyRecorded();
 w32('w32Undo').textContent=currentMode==='single'?'Undo single edit':'Undo batch edit';w32('w32Redo').textContent=currentMode==='single'?'Redo single edit':'Redo batch edit';
 w32('w32Undo').disabled=!(currentMode==='single'?w33SingleUndo:w32Undo).length;w32('w32Redo').disabled=!(currentMode==='single'?w33SingleRedo:w32Redo).length;
 w32('w32BatchActions').hidden=currentMode!=='batch';
 for(const row of batchRows.querySelectorAll('.batch-row')){
  const item=batchResults.find(x=>x.rowId===Number(row.dataset.id));
  let controls=row.querySelector('.w32-row-controls');
  if(!controls){
   controls=document.createElement('div');controls.className='w32-row-controls';
   controls.innerHTML='<span class="w32-row-status"></span><button type="button" data-w32="duplicate">Duplicate</button><button type="button" data-w32="up" aria-label="Move card up">↑</button><button type="button" data-w32="down" aria-label="Move card down">↓</button><button type="button" data-w32="drag" draggable="true" aria-label="Drag to reorder card">↕</button>';
   row.append(controls);
  }
  controls.querySelector('.w32-row-status').textContent=w32Ready(item)?'Confirmed':item?'Needs Minted confirmation':'Awaiting details';
  controls.querySelector('[data-w32="up"]').disabled=!row.previousElementSibling;
  controls.querySelector('[data-w32="down"]').disabled=!row.nextElementSibling;
 }
}
let w32Scheduled=false;
function w32Schedule(){if(w32Scheduled)return;w32Scheduled=true;queueMicrotask(()=>{w32Scheduled=false;w32Render();});}
document.addEventListener('backerfee:updated',w32Schedule);
document.addEventListener('input',w32Schedule);
document.addEventListener('change',w32Schedule);
document.addEventListener('click',w32Schedule);
w32('w32Undo').addEventListener('click',()=>currentMode==='single'?w33Travel(w33SingleUndo,w33SingleRedo):w32Travel(w32Undo,w32Redo));
w32('w32Redo').addEventListener('click',()=>currentMode==='single'?w33Travel(w33SingleRedo,w33SingleUndo):w32Travel(w32Redo,w32Undo));
for(const event of ['input','change'])document.addEventListener(event,e=>{if(w33SingleFields.has(e.target))w33Capture();});
w32('w33NewOrder').addEventListener('click',()=>{if(!window.confirm('Start another order with the same values? Only do this for a separate order.'))return;try{localStorage.removeItem('backerfee-last-completion-v1');w33Recorded='';w32Render();}catch{w32Say('Unable to update completion state.');}});
w32('w32BulkApply').addEventListener('click',()=>{
 if(currentMode!=='batch')return;
 try{const rows=bulkDiscount(batchRowsData(),w32('w32Bulk').value);w32Change(()=>renderBatchRows(rows));w32Say('Discount applied. Changed cards require fresh Minted confirmation.');}catch{w32Say('Enter a discount from 0 to 100 with up to two decimals.');}
});
batchRows.addEventListener('click',e=>{
 const btn=e.target.closest('[data-w32]');if(!btn)return;
 const row=btn.closest('.batch-row'),rows=batchRowsData(),i=rows.findIndex(x=>x.id===Number(row.dataset.id));
 if(i<0)return;
 if(btn.dataset.w32==='duplicate'){if(rows.length>=100)return w32Say('Batch limit: 100 cards.');w32Change(()=>{rows.splice(i+1,0,freshBatchCopy(rows[i],createEmptyBatchRow().id));renderBatchRows(rows);});}
 if(['up','down'].includes(btn.dataset.w32)){const j=i+(btn.dataset.w32==='up'?-1:1);w32Change(()=>renderBatchRows(moveRow(rows,i,j)));batchRows.children[j]?.querySelector('[data-w32="'+btn.dataset.w32+'"]')?.focus();}
});
let w32Drag=null;
batchRows.addEventListener('dragstart',e=>{if(!e.target.closest('[data-w32="drag"]'))return;w32Drag=Number(e.target.closest('.batch-row').dataset.id);e.dataTransfer.setData('text/plain',String(w32Drag));e.dataTransfer.effectAllowed='move';});
batchRows.addEventListener('dragover',e=>{if(w32Drag!==null&&e.target.closest('.batch-row'))e.preventDefault();});
batchRows.addEventListener('dragend',()=>{w32Drag=null;});
batchRows.addEventListener('drop',e=>{const row=e.target.closest('.batch-row');if(w32Drag===null||!row)return;e.preventDefault();const rows=batchRowsData(),from=rows.findIndex(x=>x.id===w32Drag),to=rows.findIndex(x=>x.id===Number(row.dataset.id));w32Drag=null;if(from!==to&&from>=0&&to>=0)w32Change(()=>renderBatchRows(moveRow(rows,from,to)));});
w32('w32Complete').addEventListener('click',()=>{
 const entries=currentMode==='single'?(isSingleCustomerNoteReady()?[currentAdjustment.totalCents]:[]):(w32BatchReady()?batchResults.map(x=>x.adjustment.totalCents):[]);
 if(w33AlreadyRecorded())return w32Say('Already recorded. Start another order only for a separate order.');
 const rawRef=w32('v4Ref').value.trim(),ref=normalizeOrderReference(rawRef);
 if(rawRef&&!ref)return w32Say('Use a valid order reference.');
 if(ref&&!v4Orders.some(o=>o.ref===ref)&&v4Orders.length>=5000)return w32Say('Order reference limit reached.');
 if(!entries.length||entries.some(x=>!Number.isSafeInteger(x)||x<0))return w32Say('Confirm all Minted values first.');
 if(!window.confirm('Record '+entries.length+' completed calculation(s)? Only record once per completed order.'))return;
 const now=new Date().toISOString();const next=[...w32Records,...entries.map(cents=>({day:w32Day(),at:now,cents}))].slice(-2000);
 try{const orders=ref?v4NextOrders(ref,'completed'):v4Orders,signature=w33Signature();const changes=new Map([[w32Key,JSON.stringify(next)],['backerfee-last-completion-v1',signature]]);if(ref)changes.set(v4OrderKey,JSON.stringify(orders));v4WriteLocal(changes);v4Orders=orders;w32Records=next;w33Recorded=signature;w32Say('Completion recorded locally.');w33RenderHistory();v4Dashboard();}catch{w32Say('Unable to save activity.');}
 w32Render();
});
w32('w32Recent').addEventListener('click',()=>{w32('w33History').open=true;w33RenderHistory();w32('w33History').querySelector('summary').focus();});
w32Render();

const w32Defaults={paste:'P',copy:'Q',undo:'U',redo:'R'};
const w32KeyFields={paste:'w32PasteKey',copy:'w32CopyKey',undo:'w32UndoKey',redo:'w32RedoKey'};
const w32ValidKeys=k=>k&&Object.keys(w32Defaults).every(a=>typeof k[a]==='string'&&/^[A-Z]$/.test(k[a]))&&new Set(Object.keys(w32Defaults).map(a=>k[a])).size===4;
let w32Keys={...w32Defaults};
try{const saved=JSON.parse(localStorage.getItem('backerfee-shortcuts-v1'));if(w32ValidKeys(saved))w32Keys=Object.fromEntries(Object.keys(w32Defaults).map(a=>[a,saved[a]]));}catch{}
function w32ShowKeys(){for(const [a,id] of Object.entries(w32KeyFields))w32(id).value=w32Keys[a];w32('w32ShortcutHint').textContent='Alt+'+w32Keys.paste+': paste · Alt+'+w32Keys.copy+': quick copy';}
for(const id of Object.values(w32KeyFields)){const el=w32(id);for(const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'){const option=document.createElement('option');option.value=letter;option.textContent='Alt + '+letter;el.append(option);}}
function w32SaveKeys(keys){if(!w32ValidKeys(keys))return w32Say('Choose four different letters.');try{localStorage.setItem('backerfee-shortcuts-v1',JSON.stringify(keys));w32Keys=keys;w32ShowKeys();w32Say('Keyboard shortcuts saved.');}catch{w32Say('Unable to save shortcuts.');}}
w32('w32SaveKeys').addEventListener('click',()=>w32SaveKeys(Object.fromEntries(Object.entries(w32KeyFields).map(([a,id])=>[a,w32(id).value]))));
w32('w32DefaultKeys').addEventListener('click',()=>w32SaveKeys({...w32Defaults}));
w32ShowKeys();

/* V3.3 local data management. No order identifiers or customer notes exported. */
function w33Date(value){
 if(typeof value!=='string')return '';
 if(/^\d{4}-\d{2}-\d{2}$/.test(value))return value;
 const m=value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
 return m?m[3]+'-'+m[1].padStart(2,'0')+'-'+m[2].padStart(2,'0'):'';
}
function w33Filtered(){
 const from=w32('w33From').value,to=w32('w33To').value;
 if(from&&to&&from>to)return null;
 return w32Records.filter(r=>{const day=w33Date(r.day);return (!from&&!to)||!!day&&(!from||day>=from)&&(!to||day<=to);});
}
function w33RenderHistory(){
 const rows=w33Filtered(),list=w32('w33HistoryList');
 list.replaceChildren();
 w32('w33Export').disabled=!rows?.length;
 w32('w33Clear').disabled=!w32Records.length;
 if(!rows){w32('w33HistoryTotal').textContent='Start date must not be after end date.';return;}
 const total=rows.reduce((n,r)=>n+r.cents,0);
 w32('w33HistoryTotal').textContent=rows.length+' recorded calculations · '+money(total/100)+' total adjustments'+(rows.length>100?' · showing latest 100':'');
 for(const r of rows.slice(-100).reverse()){
  const li=document.createElement('li');
  const date=new Date(r.at);
  li.textContent=(Number.isFinite(date.getTime())?date.toLocaleString('en-PH',{timeZone:'Asia/Manila'}):w33Date(r.day)||'Unknown date')+' · '+money(r.cents/100);
  list.append(li);
 }
}
function w33Download(name,content,type){
 const url=URL.createObjectURL(new Blob([content],{type}));
 const link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
for(const id of ['w33From','w33To'])w32(id).addEventListener('input',w33RenderHistory);
w32('w33History').addEventListener('toggle',()=>{if(w32('w33History').open)w33RenderHistory();});
w32('w33Export').addEventListener('click',()=>{
 const rows=w33Filtered();if(!rows?.length)return;
 const lines=rows.map(r=>{const at=new Date(r.at);return [w33Date(r.day),Number.isFinite(at.getTime())?at.toISOString():'',(r.cents/100).toFixed(2)].join(',');});
 w33Download('backerfee-activity.csv',['Date (PHT),Recorded at (UTC),Adjustment (USD)',...lines].join('\r\n'),'text/csv;charset=utf-8');
});
w32('w33Clear').addEventListener('click',()=>{
 if(!window.confirm('Permanently clear all local activity history? Calculator drafts, preferences and the last completion lock will remain.'))return;
 try{localStorage.removeItem(w32Key);w32Records=[];w32Render();w33RenderHistory();v4Dashboard();w32Say('Activity history cleared.');}catch{w32Say('Unable to clear activity.');}
});
w32('w33KeysExport').addEventListener('click',()=>w33Download('backerfee-shortcuts.json',JSON.stringify({format:'backerfee-shortcuts',version:1,shortcuts:w32Keys},null,2),'application/json'));
w32('w33KeysImport').addEventListener('change',async e=>{
 const file=e.target.files?.[0];e.target.value='';if(!file)return;
 try{
  if(file.size>8192)throw new Error('Invalid size');
  const data=JSON.parse(await file.text());
  if(data.format!=='backerfee-shortcuts'||data.version!==1||!w32ValidKeys(data.shortcuts))throw new Error('Invalid backup');
  if(!window.confirm('Replace keyboard shortcuts with this backup?'))return;
  w32SaveKeys(Object.fromEntries(Object.keys(w32Defaults).map(a=>[a,data.shortcuts[a]])));
 }catch{w32Say('Invalid shortcut backup. No shortcuts changed.');}
});
w33RenderHistory();
+row.tax:null,row.mintedTotal!==undefined?'Total ('click',()=>{
  const lines = v3El('v3Paste').value.trim().split(/\r?\n/).filter(x=>x.trim());
  const rows = lines.map(parseFinancialLine);
  if (!lines.length || lines.length>100 || rows.some(x=>!x)) return v3Say('Use price, discount or card name, price, discount (one row per line; up to 100).');
  if (currentMode==='single' && rows.length===1) {
    v4ApplySingle(rows[0]);
  } else {
    const existing = batchRowsData().filter(row=>row.backer || row.discount || row.name);
    if (existing.length+rows.length>100) return v3Say('Batch limit: 100 rows.');
    setMode('batch');
    renderBatchRows([...existing,...rows.map(({tax,mintedTotal,ship,...row})=>({...createEmptyBatchRow(),...row,ship:ship??''}))]);
    calculateBatch();
  }
  v3.mode=currentMode; v3Save();
  v3El('v3Paste').value=''; v3Say('Imported '+rows.length+' calculation(s). Confirm tax and total in Minted.');
  v4ShowImport(rows);
});
backerInput.addEventListener('paste',event=>{
  const row=parseFinancialLine(event.clipboardData?.getData('text')||'');
  if (!row || row.name) return;
  event.preventDefault(); v4ApplySingle(row);
});
v3El('v3Compact').addEventListener('change',e=>{v3.compact=e.target.checked;v3Save();v3Render();});
v3El('v3Mascot').addEventListener('change',e=>{v3.hideMascot=e.target.checked;v3Save();v3Render();});
v3El('v3SavePreset').addEventListener('click',()=>{
  const raw=discountInput.value.trim(), n=Number(raw);
  if (!raw || !DECIMAL_PATTERN.test(raw) || n<0 || n>100) return v3Say('Enter a valid single-mode discount first.');
  if (!v3.presets.includes(n) && v3.presets.length<30) v3.presets.push(n);
  v3Save();v3Render();v3Say('Discount saved.');
});
v3El('v3Presets').addEventListener('change',e=>{
  if (e.target.value!=='') {setMode('single');v3.mode='single';v3Save();v3Apply(discountInput,String(v3.presets[Number(e.target.value)]));}
});
v3El('v3DeletePreset').addEventListener('click',()=>{
  const i=v3El('v3Presets').value;if(i==='')return;v3.presets.splice(Number(i),1);v3Save();v3Render();
});
v3El('v3SaveTemplate').addEventListener('click',()=>{
  const name=v3El('v3TemplateName').value.trim(), body=v3El('v3TemplateBody').value.trim();
  if (!name || !body.includes('{fee}') || !body.includes('{taxStatement}')) return v3Say('Template requires a name, {fee}, and {taxStatement}.');
  const index=v3.templates.findIndex(x=>x.name===name);
  if(index>=0)v3.templates[index]={name,body};else if(v3.templates.length<30)v3.templates.push({name,body});
  v3Save();v3Render();v3Say('Template saved.');
});
v3El('v3Templates').addEventListener('change',e=>{
  const t=v3.templates[Number(e.target.value)];if(e.target.value===''||!t)return;
  v3El('v3TemplateName').value=t.name;v3El('v3TemplateBody').value=t.body;
});
v3El('v3ApplyTemplate').addEventListener('click',()=>{
  if(currentMode!=='single'||!isSingleCustomerNoteReady())return v3Say('Confirm single-mode Minted tax and total first.');
  const body=v3El('v3TemplateBody').value;
  if(!body.includes('{fee}')||!body.includes('{taxStatement}'))return v3Say('Template must contain fee and tax statement.');
  const statement=adjUseTaxInput.checked?'This fee includes your '+calculated.discount+'% discount and any local taxes.':'This fee reflects your '+calculated.discount+'% discount; local taxes are excluded.';
  v3Apply(noteText,body.replaceAll('{fee}',money(noteFee(calculated))).replaceAll('{discount}',String(calculated.discount)).replaceAll('{taxStatement}',statement));
  v3Say('Template applied. Review before copying.');
});
v3El('v3DeleteTemplate').addEventListener('click',()=>{const i=v3El('v3Templates').value;if(i==='')return;v3.templates.splice(Number(i),1);v3El('v3TemplateName').value='';v3El('v3TemplateBody').value='';v3Save();v3Render();});
v3El('v3SaveHistory').addEventListener('click',()=>{
  if(currentMode!=='single'||!isSingleCustomerNoteReady())return v3Say('Only confirmed single calculations can be saved.');
  v3.history.unshift({at:new Date().toISOString(),draft:readSingleDraftValues()});v3.history=v3.history.slice(0,100);v3Save();v3History();v3Say('Calculation saved locally.');
});
v3El('v3Search').addEventListener('input',v3History);
v3El('v3RestoreHistory').addEventListener('click',()=>{const i=v3El('v3History').value;if(i==='')return;setMode('single');v3.mode='single';v3Save();restoreSingleDraft(v3.history[Number(i)].draft,{persist:true});v3Say('Restored. Recheck the order in Minted.');});
v3El('v3DeleteHistory').addEventListener('click',()=>{const i=v3El('v3History').value;if(i==='')return;v3.history.splice(Number(i),1);v3Save();v3History();});
v3El('v3Export').addEventListener('click',()=>{
  const csv=[['Date','Price','Discount','Amount','Tax','Shipping','Minted total'],...v3.history.map(({at,draft:d})=>[at,d.backer,d.discount,d.adjAmount,d.adjTax,d.adjShip,d.adjMintedTotal])].map(row=>row.map(value=>'"'+String(value??'').replace(/^[=+\-@\t\r]/,"'$&").replaceAll('"','""')+'"').join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download='backerfee-history.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
let v3CopyIndex=0, v3CopySignature='';
v3El('v3QuickCopy').addEventListener('click',async()=>{
  if(currentMode!=='single'||!isSingleCustomerNoteReady())return v3Say('Confirm single-mode Minted tax and total before Quick Copy.');
  const values=[adjAmount.value,adjTax.value,adjTotal.value,noteText.value], labels=['Amount','Tax','Total','Note'];
  const signature=JSON.stringify(values);if(signature!==v3CopySignature){v3CopyIndex=0;v3CopySignature=signature;}
  const i=v3CopyIndex;
  try{await navigator.clipboard.writeText(values[i]);}catch{if(!fallbackCopy(values[i]))return v3Say('Clipboard unavailable.');}
  v3CopyIndex=(i+1)%values.length;v3Say(labels[i]+' copied. Next: '+labels[v3CopyIndex]+'.');
});
document.addEventListener('keydown',e=>{
  if(!e.altKey||e.ctrlKey||e.metaKey||e.repeat||!resetConfirmation.hidden)return;
  if(e.defaultPrevented||e.shiftKey||e.isComposing)return;
  const action=Object.keys(w32Keys).find(k=>'Key'+w32Keys[k]===e.code);
  if(!action)return;
  if(action==='paste'){e.preventDefault();v3El('v3Tools').open=true;v3El('v3Paste').focus();}
  if(action==='copy'){e.preventDefault();v3El('v3QuickCopy').click();}
  if(action==='undo'&&!w32('w32Undo').disabled){e.preventDefault();w32('w32Undo').click();}
  if(action==='redo'&&!w32('w32Redo').disabled){e.preventDefault();w32('w32Redo').click();}
});
for(const btn of [modeSingleBtn,modeBatchBtn])btn.addEventListener('click',()=>{v3.mode=currentMode;v3Save();});
if(v3.mode==='batch'&&!urlApplied)setMode('batch');
v3Render();

 // Preference-only backup: never exports order drafts, history or customer notes.
v3El('v31Backup').addEventListener('click',()=>{
  const data={format:'backerfee-preferences',version:1,preferences:normalizePreferences(v3),theme:document.documentElement.dataset.theme,taxRate:String(taxRate),customDiscount:customDiscountPreset};
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download='backerfee-preferences.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  v3Say('Preferences exported. No calculation history or drafts included.');
});
v3El('v31Restore').addEventListener('change',async e=>{
  const file=e.target.files?.[0];e.target.value='';if(!file)return;
  try{
    if(file.size>300000)throw new RangeError('Backup too large');
    const backup=readBackup(await file.text());
    if(!window.confirm('Replace saved preferences and templates? Current calculations and history will remain.'))return;
    Object.assign(v3,backup.preferences);
    if(backup.theme)applyTheme(backup.theme);
    // Restore the rate only if it will not silently change an active calculation.
    if(backup.rate && !calculated && !batchResults.length){taxRate=Number(backup.rate);taxRateInput.value=backup.rate;updateTaxRateLabels();}
    if(backup.customDiscount!==null){customDiscountPreset=backup.customDiscount;renderCustomPreset();}
    v3Save();saveSettings();v3Render();v3Say('Preferences restored. Active calculations and history were preserved.');
  }catch{v3Say('Invalid backup file. No preferences were changed.');}
});
v3El('v31OpenTools').addEventListener('click',()=>{
  v3El('v3Tools').open=true;v3El('v3Paste').focus();
});
const modeTabs=[modeSingleBtn,modeBatchBtn];
function syncModeTabFocus(){for(const tab of modeTabs)tab.tabIndex=tab.getAttribute('aria-selected')==='true'?0:-1;}
for(const tab of modeTabs){
  tab.addEventListener('click',syncModeTabFocus);
  tab.addEventListener('keydown',e=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
    e.preventDefault();const next=e.key==='Home'?modeTabs[0]:e.key==='End'?modeTabs[1]:modeTabs[1-modeTabs.indexOf(tab)];
    next.click();next.focus();
  });
}
new MutationObserver(syncModeTabFocus).observe(modeSingleBtn,{attributes:true,attributeFilter:['aria-selected']});
syncModeTabFocus();

/* V3.2 workflow controls: only existing confirmation predicates authorize completion. */
const w32=id=>document.getElementById(id);
const w32Key='backerfee-workflow-v1';
let w32Records=[];
try{const data=JSON.parse(localStorage.getItem(w32Key)||'[]');if(Array.isArray(data))w32Records=data.filter(r=>r&&typeof r.day==='string'&&Number.isSafeInteger(r.cents)&&r.cents>=0).slice(-2000);}catch{}
const w32Day=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const w32Say=t=>{w32('w32Status').textContent=t;};
const w32Undo=[],w32Redo=[];
const w33SingleUndo=[],w33SingleRedo=[];
let w33LastSingle=readSingleDraftValues();
let w33Restoring=false;
const w33SingleFields=new Set([backerInput,discountInput,adjAmount,adjShipInput,adjTax,adjMintedTotal,adjUseTaxInput,taxRateInput]);
function w33Capture(){if(w33Restoring||currentMode!=='single')return;const next=readSingleDraftValues();if(JSON.stringify(next)===JSON.stringify(w33LastSingle))return;w33SingleUndo.push(w33LastSingle);if(w33SingleUndo.length>30)w33SingleUndo.shift();w33SingleRedo.length=0;w33LastSingle=next;}
function w33Travel(from,to){if(!from.length)return;to.push(readSingleDraftValues());w33Restoring=true;try{restoreSingleDraft(from.pop(),{persist:true});w33LastSingle=readSingleDraftValues();}finally{w33Restoring=false;}w32Render();}
// Completion is locked to the exact draft until the operator explicitly starts another order.
let w33Recorded='';try{w33Recorded=localStorage.getItem('backerfee-last-completion-v1')||'';}catch{}
function w33Signature(){const normal=v=>Number(String(v??'').replaceAll(',',''))||0;return JSON.stringify(currentMode==='single'?['single',normal(backerInput.value),normal(discountInput.value),currentAdjustment?.amountCents,currentAdjustment?.taxCents,currentAdjustment?.shipCents,adjUseTaxInput.checked]:['batch',...batchResults.map(x=>JSON.stringify([x.data.backerPrice??x.data.originalPrice??batchRowsData().find(r=>r.id===x.rowId)?.backer,x.data.discount??batchRowsData().find(r=>r.id===x.rowId)?.discount,x.adjustment?.amountCents,x.adjustment?.taxCents,x.adjustment?.shipCents,x.includesLocalTaxes])).sort()]);}
function w33AlreadyRecorded(){return w33Recorded!==''&&w33Recorded===w33Signature();}
const w32Snapshot=()=>({rows:batchRowsData()});
function w32Change(fn){w32Undo.push(w32Snapshot());if(w32Undo.length>30)w32Undo.shift();w32Redo.length=0;fn();w32Render();}
function w32Restore(state){renderBatchRows(state.rows);setMode('batch');v3.mode='batch';v3Save();w32Render();}
function w32Travel(from,to){if(!from.length)return;to.push(w32Snapshot());w32Restore(from.pop());}
function w32BatchReady(){return areBatchCustomerNotesReady(batchResults) && batchRowsData().filter(r=>r.backer.trim()||r.discount.trim()||r.name.trim()).length===batchResults.length;}
function w32Ready(item){return item&&getBatchCustomerNoteBlockers([item]).length===0;}
function w32Render(){
 const stats=dailySummary(w32Records,w32Day());
 w32('w32Count').textContent=String(stats.count);w32('w32Total').textContent=money(stats.cents/100);
 const ready=currentMode==='single'?isSingleCustomerNoteReady():w32BatchReady();
 w32('w32Guide').textContent=ready?'Confirmed — review the note and record completion.':(currentMode==='single'?!calculated:!batchResults.length)?'1. Enter original price and discount.':'2. Enter actual Minted tax (if included) and matching total.';
 w32('w32Complete').disabled=!ready||w33AlreadyRecorded();
 w32('w33NewOrder').hidden=!w33AlreadyRecorded();
 w32('w32Undo').textContent=currentMode==='single'?'Undo single edit':'Undo batch edit';w32('w32Redo').textContent=currentMode==='single'?'Redo single edit':'Redo batch edit';
 w32('w32Undo').disabled=!(currentMode==='single'?w33SingleUndo:w32Undo).length;w32('w32Redo').disabled=!(currentMode==='single'?w33SingleRedo:w32Redo).length;
 w32('w32BatchActions').hidden=currentMode!=='batch';
 for(const row of batchRows.querySelectorAll('.batch-row')){
  const item=batchResults.find(x=>x.rowId===Number(row.dataset.id));
  let controls=row.querySelector('.w32-row-controls');
  if(!controls){
   controls=document.createElement('div');controls.className='w32-row-controls';
   controls.innerHTML='<span class="w32-row-status"></span><button type="button" data-w32="duplicate">Duplicate</button><button type="button" data-w32="up" aria-label="Move card up">↑</button><button type="button" data-w32="down" aria-label="Move card down">↓</button><button type="button" data-w32="drag" draggable="true" aria-label="Drag to reorder card">↕</button>';
   row.append(controls);
  }
  controls.querySelector('.w32-row-status').textContent=w32Ready(item)?'Confirmed':item?'Needs Minted confirmation':'Awaiting details';
  controls.querySelector('[data-w32="up"]').disabled=!row.previousElementSibling;
  controls.querySelector('[data-w32="down"]').disabled=!row.nextElementSibling;
 }
}
let w32Scheduled=false;
function w32Schedule(){if(w32Scheduled)return;w32Scheduled=true;queueMicrotask(()=>{w32Scheduled=false;w32Render();});}
document.addEventListener('backerfee:updated',w32Schedule);
document.addEventListener('input',w32Schedule);
document.addEventListener('change',w32Schedule);
document.addEventListener('click',w32Schedule);
w32('w32Undo').addEventListener('click',()=>currentMode==='single'?w33Travel(w33SingleUndo,w33SingleRedo):w32Travel(w32Undo,w32Redo));
w32('w32Redo').addEventListener('click',()=>currentMode==='single'?w33Travel(w33SingleRedo,w33SingleUndo):w32Travel(w32Redo,w32Undo));
for(const event of ['input','change'])document.addEventListener(event,e=>{if(w33SingleFields.has(e.target))w33Capture();});
w32('w33NewOrder').addEventListener('click',()=>{if(!window.confirm('Start another order with the same values? Only do this for a separate order.'))return;try{localStorage.removeItem('backerfee-last-completion-v1');w33Recorded='';w32Render();}catch{w32Say('Unable to update completion state.');}});
w32('w32BulkApply').addEventListener('click',()=>{
 if(currentMode!=='batch')return;
 try{const rows=bulkDiscount(batchRowsData(),w32('w32Bulk').value);w32Change(()=>renderBatchRows(rows));w32Say('Discount applied. Changed cards require fresh Minted confirmation.');}catch{w32Say('Enter a discount from 0 to 100 with up to two decimals.');}
});
batchRows.addEventListener('click',e=>{
 const btn=e.target.closest('[data-w32]');if(!btn)return;
 const row=btn.closest('.batch-row'),rows=batchRowsData(),i=rows.findIndex(x=>x.id===Number(row.dataset.id));
 if(i<0)return;
 if(btn.dataset.w32==='duplicate'){if(rows.length>=100)return w32Say('Batch limit: 100 cards.');w32Change(()=>{rows.splice(i+1,0,freshBatchCopy(rows[i],createEmptyBatchRow().id));renderBatchRows(rows);});}
 if(['up','down'].includes(btn.dataset.w32)){const j=i+(btn.dataset.w32==='up'?-1:1);w32Change(()=>renderBatchRows(moveRow(rows,i,j)));batchRows.children[j]?.querySelector('[data-w32="'+btn.dataset.w32+'"]')?.focus();}
});
let w32Drag=null;
batchRows.addEventListener('dragstart',e=>{if(!e.target.closest('[data-w32="drag"]'))return;w32Drag=Number(e.target.closest('.batch-row').dataset.id);e.dataTransfer.setData('text/plain',String(w32Drag));e.dataTransfer.effectAllowed='move';});
batchRows.addEventListener('dragover',e=>{if(w32Drag!==null&&e.target.closest('.batch-row'))e.preventDefault();});
batchRows.addEventListener('dragend',()=>{w32Drag=null;});
batchRows.addEventListener('drop',e=>{const row=e.target.closest('.batch-row');if(w32Drag===null||!row)return;e.preventDefault();const rows=batchRowsData(),from=rows.findIndex(x=>x.id===w32Drag),to=rows.findIndex(x=>x.id===Number(row.dataset.id));w32Drag=null;if(from!==to&&from>=0&&to>=0)w32Change(()=>renderBatchRows(moveRow(rows,from,to)));});
w32('w32Complete').addEventListener('click',()=>{
 const entries=currentMode==='single'?(isSingleCustomerNoteReady()?[currentAdjustment.totalCents]:[]):(w32BatchReady()?batchResults.map(x=>x.adjustment.totalCents):[]);
 if(w33AlreadyRecorded())return w32Say('Already recorded. Start another order only for a separate order.');
 if(!entries.length||entries.some(x=>!Number.isSafeInteger(x)||x<0))return w32Say('Confirm all Minted values first.');
 if(!window.confirm('Record '+entries.length+' completed calculation(s)? Only record once per completed order.'))return;
 const now=new Date().toISOString();const next=[...w32Records,...entries.map(cents=>({day:w32Day(),at:now,cents}))].slice(-2000);
 try{localStorage.setItem(w32Key,JSON.stringify(next));w32Records=next;w33Recorded=w33Signature();localStorage.setItem('backerfee-last-completion-v1',w33Recorded);w32Say('Completion recorded locally.');w33RenderHistory();}catch{w32Say('Unable to save activity.');}
 w32Render();
});
w32('w32Recent').addEventListener('click',()=>{w32('w33History').open=true;w33RenderHistory();w32('w33History').querySelector('summary').focus();});
w32Render();

const w32Defaults={paste:'P',copy:'Q',undo:'U',redo:'R'};
const w32KeyFields={paste:'w32PasteKey',copy:'w32CopyKey',undo:'w32UndoKey',redo:'w32RedoKey'};
const w32ValidKeys=k=>k&&Object.keys(w32Defaults).every(a=>typeof k[a]==='string'&&/^[A-Z]$/.test(k[a]))&&new Set(Object.keys(w32Defaults).map(a=>k[a])).size===4;
let w32Keys={...w32Defaults};
try{const saved=JSON.parse(localStorage.getItem('backerfee-shortcuts-v1'));if(w32ValidKeys(saved))w32Keys=Object.fromEntries(Object.keys(w32Defaults).map(a=>[a,saved[a]]));}catch{}
function w32ShowKeys(){for(const [a,id] of Object.entries(w32KeyFields))w32(id).value=w32Keys[a];w32('w32ShortcutHint').textContent='Alt+'+w32Keys.paste+': paste · Alt+'+w32Keys.copy+': quick copy';}
for(const id of Object.values(w32KeyFields)){const el=w32(id);for(const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'){const option=document.createElement('option');option.value=letter;option.textContent='Alt + '+letter;el.append(option);}}
function w32SaveKeys(keys){if(!w32ValidKeys(keys))return w32Say('Choose four different letters.');try{localStorage.setItem('backerfee-shortcuts-v1',JSON.stringify(keys));w32Keys=keys;w32ShowKeys();w32Say('Keyboard shortcuts saved.');}catch{w32Say('Unable to save shortcuts.');}}
w32('w32SaveKeys').addEventListener('click',()=>w32SaveKeys(Object.fromEntries(Object.entries(w32KeyFields).map(([a,id])=>[a,w32(id).value]))));
w32('w32DefaultKeys').addEventListener('click',()=>w32SaveKeys({...w32Defaults}));
w32ShowKeys();

/* V3.3 local data management. No order identifiers or customer notes exported. */
function w33Date(value){
 if(typeof value!=='string')return '';
 if(/^\d{4}-\d{2}-\d{2}$/.test(value))return value;
 const m=value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
 return m?m[3]+'-'+m[1].padStart(2,'0')+'-'+m[2].padStart(2,'0'):'';
}
function w33Filtered(){
 const from=w32('w33From').value,to=w32('w33To').value;
 if(from&&to&&from>to)return null;
 return w32Records.filter(r=>{const day=w33Date(r.day);return (!from&&!to)||!!day&&(!from||day>=from)&&(!to||day<=to);});
}
function w33RenderHistory(){
 const rows=w33Filtered(),list=w32('w33HistoryList');
 list.replaceChildren();
 w32('w33Export').disabled=!rows?.length;
 w32('w33Clear').disabled=!w32Records.length;
 if(!rows){w32('w33HistoryTotal').textContent='Start date must not be after end date.';return;}
 const total=rows.reduce((n,r)=>n+r.cents,0);
 w32('w33HistoryTotal').textContent=rows.length+' recorded calculations · '+money(total/100)+' total adjustments'+(rows.length>100?' · showing latest 100':'');
 for(const r of rows.slice(-100).reverse()){
  const li=document.createElement('li');
  const date=new Date(r.at);
  li.textContent=(Number.isFinite(date.getTime())?date.toLocaleString('en-PH',{timeZone:'Asia/Manila'}):w33Date(r.day)||'Unknown date')+' · '+money(r.cents/100);
  list.append(li);
 }
}
function w33Download(name,content,type){
 const url=URL.createObjectURL(new Blob([content],{type}));
 const link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
for(const id of ['w33From','w33To'])w32(id).addEventListener('input',w33RenderHistory);
w32('w33History').addEventListener('toggle',()=>{if(w32('w33History').open)w33RenderHistory();});
w32('w33Export').addEventListener('click',()=>{
 const rows=w33Filtered();if(!rows?.length)return;
 const lines=rows.map(r=>{const at=new Date(r.at);return [w33Date(r.day),Number.isFinite(at.getTime())?at.toISOString():'',(r.cents/100).toFixed(2)].join(',');});
 w33Download('backerfee-activity.csv',['Date (PHT),Recorded at (UTC),Adjustment (USD)',...lines].join('\r\n'),'text/csv;charset=utf-8');
});
w32('w33Clear').addEventListener('click',()=>{
 if(!window.confirm('Permanently clear all local activity history? Calculator drafts, preferences and the last completion lock will remain.'))return;
 try{localStorage.removeItem(w32Key);w32Records=[];w32Render();w33RenderHistory();w32Say('Activity history cleared.');}catch{w32Say('Unable to clear activity.');}
});
w32('w33KeysExport').addEventListener('click',()=>w33Download('backerfee-shortcuts.json',JSON.stringify({format:'backerfee-shortcuts',version:1,shortcuts:w32Keys},null,2),'application/json'));
w32('w33KeysImport').addEventListener('change',async e=>{
 const file=e.target.files?.[0];e.target.value='';if(!file)return;
 try{
  if(file.size>8192)throw new Error('Invalid size');
  const data=JSON.parse(await file.text());
  if(data.format!=='backerfee-shortcuts'||data.version!==1||!w32ValidKeys(data.shortcuts))throw new Error('Invalid backup');
  if(!window.confirm('Replace keyboard shortcuts with this backup?'))return;
  w32SaveKeys(Object.fromEntries(Object.keys(w32Defaults).map(a=>[a,data.shortcuts[a]])));
 }catch{w32Say('Invalid shortcut backup. No shortcuts changed.');}
});
w33RenderHistory();
+row.mintedTotal:null].filter(Boolean).join(' · ')).map((hint,i)=>hint?'Row '+(i+1)+': '+hint:'').filter(Boolean);
 v3El('v4ImportHint').textContent=hints.length?'Unverified pasted values — check in Minted and enter manually: '+hints.join(' | '):'';
}
function v4ApplySingle(row){
 adjMintedTotal.value='';v3Apply(backerInput,row.backer);v3Apply(discountInput,row.discount);
 v3Apply(adjShipInput,row.ship??'');
 v4ShowImport([row]);saveSingleDraft();
}
v3El('v3Import').addEventListener('click',()=>{
  const lines = v3El('v3Paste').value.trim().split(/\r?\n/).filter(x=>x.trim());
  const rows = lines.map(parseFinancialLine);
  if (!lines.length || lines.length>100 || rows.some(x=>!x)) return v3Say('Use price, discount or card name, price, discount (one row per line; up to 100).');
  if (currentMode==='single' && rows.length===1) {
    v4ApplySingle(rows[0]);
  } else {
    const existing = batchRowsData().filter(row=>row.backer || row.discount || row.name);
    if (existing.length+rows.length>100) return v3Say('Batch limit: 100 rows.');
    setMode('batch');
    renderBatchRows([...existing,...rows.map(({tax,mintedTotal,ship,...row})=>({...createEmptyBatchRow(),...row,ship:ship??''}))]);
    calculateBatch();
  }
  v3.mode=currentMode; v3Save();
  v3El('v3Paste').value=''; v3Say('Imported '+rows.length+' calculation(s). Confirm tax and total in Minted.');
  v4ShowImport(rows);
});
backerInput.addEventListener('paste',event=>{
  const row=parseFinancialLine(event.clipboardData?.getData('text')||'');
  if (!row || row.name) return;
  event.preventDefault(); v4ApplySingle(row);
});
v3El('v3Compact').addEventListener('change',e=>{v3.compact=e.target.checked;v3Save();v3Render();});
v3El('v3Mascot').addEventListener('change',e=>{v3.hideMascot=e.target.checked;v3Save();v3Render();});
v3El('v3SavePreset').addEventListener('click',()=>{
  const raw=discountInput.value.trim(), n=Number(raw);
  if (!raw || !DECIMAL_PATTERN.test(raw) || n<0 || n>100) return v3Say('Enter a valid single-mode discount first.');
  if (!v3.presets.includes(n) && v3.presets.length<30) v3.presets.push(n);
  v3Save();v3Render();v3Say('Discount saved.');
});
v3El('v3Presets').addEventListener('change',e=>{
  if (e.target.value!=='') {setMode('single');v3.mode='single';v3Save();v3Apply(discountInput,String(v3.presets[Number(e.target.value)]));}
});
v3El('v3DeletePreset').addEventListener('click',()=>{
  const i=v3El('v3Presets').value;if(i==='')return;v3.presets.splice(Number(i),1);v3Save();v3Render();
});
v3El('v3SaveTemplate').addEventListener('click',()=>{
  const name=v3El('v3TemplateName').value.trim(), body=v3El('v3TemplateBody').value.trim();
  if (!name || !body.includes('{fee}') || !body.includes('{taxStatement}')) return v3Say('Template requires a name, {fee}, and {taxStatement}.');
  const index=v3.templates.findIndex(x=>x.name===name);
  if(index>=0)v3.templates[index]={name,body};else if(v3.templates.length<30)v3.templates.push({name,body});
  v3Save();v3Render();v3Say('Template saved.');
});
v3El('v3Templates').addEventListener('change',e=>{
  const t=v3.templates[Number(e.target.value)];if(e.target.value===''||!t)return;
  v3El('v3TemplateName').value=t.name;v3El('v3TemplateBody').value=t.body;
});
v3El('v3ApplyTemplate').addEventListener('click',()=>{
  if(currentMode!=='single'||!isSingleCustomerNoteReady())return v3Say('Confirm single-mode Minted tax and total first.');
  const body=v3El('v3TemplateBody').value;
  if(!body.includes('{fee}')||!body.includes('{taxStatement}'))return v3Say('Template must contain fee and tax statement.');
  const statement=adjUseTaxInput.checked?'This fee includes your '+calculated.discount+'% discount and any local taxes.':'This fee reflects your '+calculated.discount+'% discount; local taxes are excluded.';
  v3Apply(noteText,body.replaceAll('{fee}',money(noteFee(calculated))).replaceAll('{discount}',String(calculated.discount)).replaceAll('{taxStatement}',statement));
  v3Say('Template applied. Review before copying.');
});
v3El('v3DeleteTemplate').addEventListener('click',()=>{const i=v3El('v3Templates').value;if(i==='')return;v3.templates.splice(Number(i),1);v3El('v3TemplateName').value='';v3El('v3TemplateBody').value='';v3Save();v3Render();});
v3El('v3SaveHistory').addEventListener('click',()=>{
  if(currentMode!=='single'||!isSingleCustomerNoteReady())return v3Say('Only confirmed single calculations can be saved.');
  v3.history.unshift({at:new Date().toISOString(),draft:readSingleDraftValues()});v3.history=v3.history.slice(0,100);v3Save();v3History();v3Say('Calculation saved locally.');
});
v3El('v3Search').addEventListener('input',v3History);
v3El('v3RestoreHistory').addEventListener('click',()=>{const i=v3El('v3History').value;if(i==='')return;setMode('single');v3.mode='single';v3Save();restoreSingleDraft(v3.history[Number(i)].draft,{persist:true});v3Say('Restored. Recheck the order in Minted.');});
v3El('v3DeleteHistory').addEventListener('click',()=>{const i=v3El('v3History').value;if(i==='')return;v3.history.splice(Number(i),1);v3Save();v3History();});
v3El('v3Export').addEventListener('click',()=>{
  const csv=[['Date','Price','Discount','Amount','Tax','Shipping','Minted total'],...v3.history.map(({at,draft:d})=>[at,d.backer,d.discount,d.adjAmount,d.adjTax,d.adjShip,d.adjMintedTotal])].map(row=>row.map(value=>'"'+String(value??'').replace(/^[=+\-@\t\r]/,"'$&").replaceAll('"','""')+'"').join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download='backerfee-history.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
let v3CopyIndex=0, v3CopySignature='';
v3El('v3QuickCopy').addEventListener('click',async()=>{
  if(currentMode!=='single'||!isSingleCustomerNoteReady())return v3Say('Confirm single-mode Minted tax and total before Quick Copy.');
  const values=[adjAmount.value,adjTax.value,adjTotal.value,noteText.value], labels=['Amount','Tax','Total','Note'];
  const signature=JSON.stringify(values);if(signature!==v3CopySignature){v3CopyIndex=0;v3CopySignature=signature;}
  const i=v3CopyIndex;
  try{await navigator.clipboard.writeText(values[i]);}catch{if(!fallbackCopy(values[i]))return v3Say('Clipboard unavailable.');}
  v3CopyIndex=(i+1)%values.length;v3Say(labels[i]+' copied. Next: '+labels[v3CopyIndex]+'.');
});
document.addEventListener('keydown',e=>{
  if(!e.altKey||e.ctrlKey||e.metaKey||e.repeat||!resetConfirmation.hidden)return;
  if(e.defaultPrevented||e.shiftKey||e.isComposing)return;
  const action=Object.keys(w32Keys).find(k=>'Key'+w32Keys[k]===e.code);
  if(!action)return;
  if(action==='paste'){e.preventDefault();v3El('v3Tools').open=true;v3El('v3Paste').focus();}
  if(action==='copy'){e.preventDefault();v3El('v3QuickCopy').click();}
  if(action==='undo'&&!w32('w32Undo').disabled){e.preventDefault();w32('w32Undo').click();}
  if(action==='redo'&&!w32('w32Redo').disabled){e.preventDefault();w32('w32Redo').click();}
});
for(const btn of [modeSingleBtn,modeBatchBtn])btn.addEventListener('click',()=>{v3.mode=currentMode;v3Save();});
if(v3.mode==='batch'&&!urlApplied)setMode('batch');
v3Render();

 // Preference-only backup: never exports order drafts, history or customer notes.
v3El('v31Backup').addEventListener('click',()=>{
  const data={format:'backerfee-preferences',version:1,preferences:normalizePreferences(v3),theme:document.documentElement.dataset.theme,taxRate:String(taxRate),customDiscount:customDiscountPreset};
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download='backerfee-preferences.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  v3Say('Preferences exported. No calculation history or drafts included.');
});
v3El('v31Restore').addEventListener('change',async e=>{
  const file=e.target.files?.[0];e.target.value='';if(!file)return;
  try{
    if(file.size>300000)throw new RangeError('Backup too large');
    const backup=readBackup(await file.text());
    if(!window.confirm('Replace saved preferences and templates? Current calculations and history will remain.'))return;
    Object.assign(v3,backup.preferences);
    if(backup.theme)applyTheme(backup.theme);
    // Restore the rate only if it will not silently change an active calculation.
    if(backup.rate && !calculated && !batchResults.length){taxRate=Number(backup.rate);taxRateInput.value=backup.rate;updateTaxRateLabels();}
    if(backup.customDiscount!==null){customDiscountPreset=backup.customDiscount;renderCustomPreset();}
    v3Save();saveSettings();v3Render();v3Say('Preferences restored. Active calculations and history were preserved.');
  }catch{v3Say('Invalid backup file. No preferences were changed.');}
});
v3El('v31OpenTools').addEventListener('click',()=>{
  v3El('v3Tools').open=true;v3El('v3Paste').focus();
});
const modeTabs=[modeSingleBtn,modeBatchBtn];
function syncModeTabFocus(){for(const tab of modeTabs)tab.tabIndex=tab.getAttribute('aria-selected')==='true'?0:-1;}
for(const tab of modeTabs){
  tab.addEventListener('click',syncModeTabFocus);
  tab.addEventListener('keydown',e=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
    e.preventDefault();const next=e.key==='Home'?modeTabs[0]:e.key==='End'?modeTabs[1]:modeTabs[1-modeTabs.indexOf(tab)];
    next.click();next.focus();
  });
}
new MutationObserver(syncModeTabFocus).observe(modeSingleBtn,{attributes:true,attributeFilter:['aria-selected']});
syncModeTabFocus();

/* V3.2 workflow controls: only existing confirmation predicates authorize completion. */
const w32=id=>document.getElementById(id);
const w32Key='backerfee-workflow-v1';
let w32Records=[];
try{const data=JSON.parse(localStorage.getItem(w32Key)||'[]');if(Array.isArray(data))w32Records=data.filter(r=>r&&typeof r.day==='string'&&Number.isSafeInteger(r.cents)&&r.cents>=0).slice(-2000);}catch{}
const w32Day=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const w32Say=t=>{w32('w32Status').textContent=t;};
const w32Undo=[],w32Redo=[];
const w33SingleUndo=[],w33SingleRedo=[];
let w33LastSingle=readSingleDraftValues();
let w33Restoring=false;
const w33SingleFields=new Set([backerInput,discountInput,adjAmount,adjShipInput,adjTax,adjMintedTotal,adjUseTaxInput,taxRateInput]);
function w33Capture(){if(w33Restoring||currentMode!=='single')return;const next=readSingleDraftValues();if(JSON.stringify(next)===JSON.stringify(w33LastSingle))return;w33SingleUndo.push(w33LastSingle);if(w33SingleUndo.length>30)w33SingleUndo.shift();w33SingleRedo.length=0;w33LastSingle=next;}
function w33Travel(from,to){if(!from.length)return;to.push(readSingleDraftValues());w33Restoring=true;try{restoreSingleDraft(from.pop(),{persist:true});w33LastSingle=readSingleDraftValues();}finally{w33Restoring=false;}w32Render();}
// Completion is locked to the exact draft until the operator explicitly starts another order.
let w33Recorded='';try{w33Recorded=localStorage.getItem('backerfee-last-completion-v1')||'';}catch{}
function w33Signature(){const normal=v=>Number(String(v??'').replaceAll(',',''))||0;return JSON.stringify(currentMode==='single'?['single',normal(backerInput.value),normal(discountInput.value),currentAdjustment?.amountCents,currentAdjustment?.taxCents,currentAdjustment?.shipCents,adjUseTaxInput.checked]:['batch',...batchResults.map(x=>JSON.stringify([x.data.backerPrice??x.data.originalPrice??batchRowsData().find(r=>r.id===x.rowId)?.backer,x.data.discount??batchRowsData().find(r=>r.id===x.rowId)?.discount,x.adjustment?.amountCents,x.adjustment?.taxCents,x.adjustment?.shipCents,x.includesLocalTaxes])).sort()]);}
function w33AlreadyRecorded(){return w33Recorded!==''&&w33Recorded===w33Signature();}
const w32Snapshot=()=>({rows:batchRowsData()});
function w32Change(fn){w32Undo.push(w32Snapshot());if(w32Undo.length>30)w32Undo.shift();w32Redo.length=0;fn();w32Render();}
function w32Restore(state){renderBatchRows(state.rows);setMode('batch');v3.mode='batch';v3Save();w32Render();}
function w32Travel(from,to){if(!from.length)return;to.push(w32Snapshot());w32Restore(from.pop());}
function w32BatchReady(){return areBatchCustomerNotesReady(batchResults) && batchRowsData().filter(r=>r.backer.trim()||r.discount.trim()||r.name.trim()).length===batchResults.length;}
function w32Ready(item){return item&&getBatchCustomerNoteBlockers([item]).length===0;}
function w32Render(){
 const stats=dailySummary(w32Records,w32Day());
 w32('w32Count').textContent=String(stats.count);w32('w32Total').textContent=money(stats.cents/100);
 const ready=currentMode==='single'?isSingleCustomerNoteReady():w32BatchReady();
 w32('w32Guide').textContent=ready?'Confirmed — review the note and record completion.':(currentMode==='single'?!calculated:!batchResults.length)?'1. Enter original price and discount.':'2. Enter actual Minted tax (if included) and matching total.';
 w32('w32Complete').disabled=!ready||w33AlreadyRecorded();
 w32('w33NewOrder').hidden=!w33AlreadyRecorded();
 w32('w32Undo').textContent=currentMode==='single'?'Undo single edit':'Undo batch edit';w32('w32Redo').textContent=currentMode==='single'?'Redo single edit':'Redo batch edit';
 w32('w32Undo').disabled=!(currentMode==='single'?w33SingleUndo:w32Undo).length;w32('w32Redo').disabled=!(currentMode==='single'?w33SingleRedo:w32Redo).length;
 w32('w32BatchActions').hidden=currentMode!=='batch';
 for(const row of batchRows.querySelectorAll('.batch-row')){
  const item=batchResults.find(x=>x.rowId===Number(row.dataset.id));
  let controls=row.querySelector('.w32-row-controls');
  if(!controls){
   controls=document.createElement('div');controls.className='w32-row-controls';
   controls.innerHTML='<span class="w32-row-status"></span><button type="button" data-w32="duplicate">Duplicate</button><button type="button" data-w32="up" aria-label="Move card up">↑</button><button type="button" data-w32="down" aria-label="Move card down">↓</button><button type="button" data-w32="drag" draggable="true" aria-label="Drag to reorder card">↕</button>';
   row.append(controls);
  }
  controls.querySelector('.w32-row-status').textContent=w32Ready(item)?'Confirmed':item?'Needs Minted confirmation':'Awaiting details';
  controls.querySelector('[data-w32="up"]').disabled=!row.previousElementSibling;
  controls.querySelector('[data-w32="down"]').disabled=!row.nextElementSibling;
 }
}
let w32Scheduled=false;
function w32Schedule(){if(w32Scheduled)return;w32Scheduled=true;queueMicrotask(()=>{w32Scheduled=false;w32Render();});}
document.addEventListener('backerfee:updated',w32Schedule);
document.addEventListener('input',w32Schedule);
document.addEventListener('change',w32Schedule);
document.addEventListener('click',w32Schedule);
w32('w32Undo').addEventListener('click',()=>currentMode==='single'?w33Travel(w33SingleUndo,w33SingleRedo):w32Travel(w32Undo,w32Redo));
w32('w32Redo').addEventListener('click',()=>currentMode==='single'?w33Travel(w33SingleRedo,w33SingleUndo):w32Travel(w32Redo,w32Undo));
for(const event of ['input','change'])document.addEventListener(event,e=>{if(w33SingleFields.has(e.target))w33Capture();});
w32('w33NewOrder').addEventListener('click',()=>{if(!window.confirm('Start another order with the same values? Only do this for a separate order.'))return;try{localStorage.removeItem('backerfee-last-completion-v1');w33Recorded='';w32Render();}catch{w32Say('Unable to update completion state.');}});
w32('w32BulkApply').addEventListener('click',()=>{
 if(currentMode!=='batch')return;
 try{const rows=bulkDiscount(batchRowsData(),w32('w32Bulk').value);w32Change(()=>renderBatchRows(rows));w32Say('Discount applied. Changed cards require fresh Minted confirmation.');}catch{w32Say('Enter a discount from 0 to 100 with up to two decimals.');}
});
batchRows.addEventListener('click',e=>{
 const btn=e.target.closest('[data-w32]');if(!btn)return;
 const row=btn.closest('.batch-row'),rows=batchRowsData(),i=rows.findIndex(x=>x.id===Number(row.dataset.id));
 if(i<0)return;
 if(btn.dataset.w32==='duplicate'){if(rows.length>=100)return w32Say('Batch limit: 100 cards.');w32Change(()=>{rows.splice(i+1,0,freshBatchCopy(rows[i],createEmptyBatchRow().id));renderBatchRows(rows);});}
 if(['up','down'].includes(btn.dataset.w32)){const j=i+(btn.dataset.w32==='up'?-1:1);w32Change(()=>renderBatchRows(moveRow(rows,i,j)));batchRows.children[j]?.querySelector('[data-w32="'+btn.dataset.w32+'"]')?.focus();}
});
let w32Drag=null;
batchRows.addEventListener('dragstart',e=>{if(!e.target.closest('[data-w32="drag"]'))return;w32Drag=Number(e.target.closest('.batch-row').dataset.id);e.dataTransfer.setData('text/plain',String(w32Drag));e.dataTransfer.effectAllowed='move';});
batchRows.addEventListener('dragover',e=>{if(w32Drag!==null&&e.target.closest('.batch-row'))e.preventDefault();});
batchRows.addEventListener('dragend',()=>{w32Drag=null;});
batchRows.addEventListener('drop',e=>{const row=e.target.closest('.batch-row');if(w32Drag===null||!row)return;e.preventDefault();const rows=batchRowsData(),from=rows.findIndex(x=>x.id===w32Drag),to=rows.findIndex(x=>x.id===Number(row.dataset.id));w32Drag=null;if(from!==to&&from>=0&&to>=0)w32Change(()=>renderBatchRows(moveRow(rows,from,to)));});
w32('w32Complete').addEventListener('click',()=>{
 const entries=currentMode==='single'?(isSingleCustomerNoteReady()?[currentAdjustment.totalCents]:[]):(w32BatchReady()?batchResults.map(x=>x.adjustment.totalCents):[]);
 if(w33AlreadyRecorded())return w32Say('Already recorded. Start another order only for a separate order.');
 if(!entries.length||entries.some(x=>!Number.isSafeInteger(x)||x<0))return w32Say('Confirm all Minted values first.');
 if(!window.confirm('Record '+entries.length+' completed calculation(s)? Only record once per completed order.'))return;
 const now=new Date().toISOString();const next=[...w32Records,...entries.map(cents=>({day:w32Day(),at:now,cents}))].slice(-2000);
 try{localStorage.setItem(w32Key,JSON.stringify(next));w32Records=next;w33Recorded=w33Signature();localStorage.setItem('backerfee-last-completion-v1',w33Recorded);w32Say('Completion recorded locally.');w33RenderHistory();}catch{w32Say('Unable to save activity.');}
 w32Render();
});
w32('w32Recent').addEventListener('click',()=>{w32('w33History').open=true;w33RenderHistory();w32('w33History').querySelector('summary').focus();});
w32Render();

const w32Defaults={paste:'P',copy:'Q',undo:'U',redo:'R'};
const w32KeyFields={paste:'w32PasteKey',copy:'w32CopyKey',undo:'w32UndoKey',redo:'w32RedoKey'};
const w32ValidKeys=k=>k&&Object.keys(w32Defaults).every(a=>typeof k[a]==='string'&&/^[A-Z]$/.test(k[a]))&&new Set(Object.keys(w32Defaults).map(a=>k[a])).size===4;
let w32Keys={...w32Defaults};
try{const saved=JSON.parse(localStorage.getItem('backerfee-shortcuts-v1'));if(w32ValidKeys(saved))w32Keys=Object.fromEntries(Object.keys(w32Defaults).map(a=>[a,saved[a]]));}catch{}
function w32ShowKeys(){for(const [a,id] of Object.entries(w32KeyFields))w32(id).value=w32Keys[a];w32('w32ShortcutHint').textContent='Alt+'+w32Keys.paste+': paste · Alt+'+w32Keys.copy+': quick copy';}
for(const id of Object.values(w32KeyFields)){const el=w32(id);for(const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'){const option=document.createElement('option');option.value=letter;option.textContent='Alt + '+letter;el.append(option);}}
function w32SaveKeys(keys){if(!w32ValidKeys(keys))return w32Say('Choose four different letters.');try{localStorage.setItem('backerfee-shortcuts-v1',JSON.stringify(keys));w32Keys=keys;w32ShowKeys();w32Say('Keyboard shortcuts saved.');}catch{w32Say('Unable to save shortcuts.');}}
w32('w32SaveKeys').addEventListener('click',()=>w32SaveKeys(Object.fromEntries(Object.entries(w32KeyFields).map(([a,id])=>[a,w32(id).value]))));
w32('w32DefaultKeys').addEventListener('click',()=>w32SaveKeys({...w32Defaults}));
w32ShowKeys();

/* V3.3 local data management. No order identifiers or customer notes exported. */
function w33Date(value){
 if(typeof value!=='string')return '';
 if(/^\d{4}-\d{2}-\d{2}$/.test(value))return value;
 const m=value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
 return m?m[3]+'-'+m[1].padStart(2,'0')+'-'+m[2].padStart(2,'0'):'';
}
function w33Filtered(){
 const from=w32('w33From').value,to=w32('w33To').value;
 if(from&&to&&from>to)return null;
 return w32Records.filter(r=>{const day=w33Date(r.day);return (!from&&!to)||!!day&&(!from||day>=from)&&(!to||day<=to);});
}
function w33RenderHistory(){
 const rows=w33Filtered(),list=w32('w33HistoryList');
 list.replaceChildren();
 w32('w33Export').disabled=!rows?.length;
 w32('w33Clear').disabled=!w32Records.length;
 if(!rows){w32('w33HistoryTotal').textContent='Start date must not be after end date.';return;}
 const total=rows.reduce((n,r)=>n+r.cents,0);
 w32('w33HistoryTotal').textContent=rows.length+' recorded calculations · '+money(total/100)+' total adjustments'+(rows.length>100?' · showing latest 100':'');
 for(const r of rows.slice(-100).reverse()){
  const li=document.createElement('li');
  const date=new Date(r.at);
  li.textContent=(Number.isFinite(date.getTime())?date.toLocaleString('en-PH',{timeZone:'Asia/Manila'}):w33Date(r.day)||'Unknown date')+' · '+money(r.cents/100);
  list.append(li);
 }
}
function w33Download(name,content,type){
 const url=URL.createObjectURL(new Blob([content],{type}));
 const link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
for(const id of ['w33From','w33To'])w32(id).addEventListener('input',w33RenderHistory);
w32('w33History').addEventListener('toggle',()=>{if(w32('w33History').open)w33RenderHistory();});
w32('w33Export').addEventListener('click',()=>{
 const rows=w33Filtered();if(!rows?.length)return;
 const lines=rows.map(r=>{const at=new Date(r.at);return [w33Date(r.day),Number.isFinite(at.getTime())?at.toISOString():'',(r.cents/100).toFixed(2)].join(',');});
 w33Download('backerfee-activity.csv',['Date (PHT),Recorded at (UTC),Adjustment (USD)',...lines].join('\r\n'),'text/csv;charset=utf-8');
});
w32('w33Clear').addEventListener('click',()=>{
 if(!window.confirm('Permanently clear all local activity history? Calculator drafts, preferences and the last completion lock will remain.'))return;
 try{localStorage.removeItem(w32Key);w32Records=[];w32Render();w33RenderHistory();w32Say('Activity history cleared.');}catch{w32Say('Unable to clear activity.');}
});
w32('w33KeysExport').addEventListener('click',()=>w33Download('backerfee-shortcuts.json',JSON.stringify({format:'backerfee-shortcuts',version:1,shortcuts:w32Keys},null,2),'application/json'));
w32('w33KeysImport').addEventListener('change',async e=>{
 const file=e.target.files?.[0];e.target.value='';if(!file)return;
 try{
  if(file.size>8192)throw new Error('Invalid size');
  const data=JSON.parse(await file.text());
  if(data.format!=='backerfee-shortcuts'||data.version!==1||!w32ValidKeys(data.shortcuts))throw new Error('Invalid backup');
  if(!window.confirm('Replace keyboard shortcuts with this backup?'))return;
  w32SaveKeys(Object.fromEntries(Object.keys(w32Defaults).map(a=>[a,data.shortcuts[a]])));
 }catch{w32Say('Invalid shortcut backup. No shortcuts changed.');}
});
w33RenderHistory();

function v4RenderOrders(){
 const raw=w32('v4Ref').value.trim(),ref=normalizeOrderReference(raw),saved=v4Orders.find(o=>o.ref===ref);
 const ready=currentMode==='single'?isSingleCustomerNoteReady():w32BatchReady();
 w32('v4OrderStatus').textContent=raw&&!ref?'Use letters, digits, hyphens or underscores.':saved?.status==='completed'?'This reference is already completed. Use a different reference for another order.':ready?'Current calculation confirmed.': 'Current calculation pending confirmation.';
 w32('v4SavePending').disabled=!ref||saved?.status==='completed';
 if(!w32('v4Orders').open)return;
 const query=w32('v4OrderSearch').value.toUpperCase(),list=w32('v4OrderList');list.replaceChildren();
 for(const order of v4Orders.filter(o=>o.ref.includes(query)).slice(-100).reverse()){
  const li=document.createElement('li');li.textContent=order.ref+' · '+order.status;list.append(li);
 }
}
w32('v4OrderSearch').addEventListener('input',v4RenderOrders);
w32('v4Orders').addEventListener('toggle',v4RenderOrders);
w32('v4SavePending').addEventListener('click',()=>{
 const ref=normalizeOrderReference(w32('v4Ref').value);if(!ref||v4Orders.some(o=>o.ref===ref&&o.status==='completed'))return;
 try{v4SaveOrder(ref,(currentMode==='single'?isSingleCustomerNoteReady():w32BatchReady())?'confirmed':'pending');v4RenderOrders();}catch{w32Say('Unable to save order reference.');}
});
function v4Preview(){
 const body=v3El('v3TemplateBody').value;
 const valid=currentMode==='single'&&isSingleCustomerNoteReady();
 const statement=adjUseTaxInput.checked?'This fee includes your '+(calculated?.discount??'[discount]')+'% discount and any local taxes.':'This fee reflects your '+(calculated?.discount??20)+'% discount; local taxes are excluded.';
 w32('v4NotePreview').value=body.replaceAll('{fee}',valid?money(noteFee(calculated)):'[confirmed fee]').replaceAll('{discount}',String(calculated?.discount??20)).replaceAll('{taxStatement}',statement);
 const warnings=[];if(!body.includes('{fee}')||!body.includes('{taxStatement}'))warnings.push('Include {fee} and {taxStatement}.');if(/ {2,}/.test(body))warnings.push('Check repeated spaces.');if(/\b(\w+)\s+\1\b/i.test(body))warnings.push('Check repeated words.');
 w32('v4NoteLint').textContent=warnings.join(' ')||'Review wording before applying.';
}
document.addEventListener('input',v4Preview);document.addEventListener('click',v4Preview);
let v4Goal=0;try{v4Goal=Math.min(10000,Math.max(0,Math.floor(Number(localStorage.getItem('backerfee-goal-v1'))||0)));}catch{}
w32('v4Goal').value=String(v4Goal);
function v4Dashboard(){
 if(!w32('v4Dashboard').open)return;
 const today=w33Date(w32Day()),date=new Date(today+'T00:00:00Z'),period=w32('v4Period').value;
 if(period==='week')date.setUTCDate(date.getUTCDate()-6);if(period==='month')date.setUTCDate(1);
 const from=date.toISOString().slice(0,10),records=w32Records.map(r=>({...r,day:w33Date(r.day)})),stats=summarizeActivity(records,from,today),day=summarizeActivity(records,today,today);
 w32('v4Stats').textContent=stats.count+' calculations · '+money(stats.cents/100)+' total · '+money(stats.averageCents/100)+' average';
 w32('v4GoalStatus').textContent=v4Goal?day.count+' / '+v4Goal+' daily goal':'No daily goal set.';
 const list=w32('v4Trend');list.replaceChildren();for(let d=new Date(date);d.toISOString().slice(0,10)<=today;d.setUTCDate(d.getUTCDate()+1)){const key=d.toISOString().slice(0,10),stat=summarizeActivity(records,key,key),li=document.createElement('li');li.textContent=key+' · '+stat.count+' · '+money(stat.cents/100);list.append(li);}
}
w32('v4Dashboard').addEventListener('toggle',v4Dashboard);w32('v4Period').addEventListener('change',v4Dashboard);
w32('v4Goal').addEventListener('change',()=>{const n=Number(w32('v4Goal').value);if(!Number.isInteger(n)||n<0||n>10000)return;try{localStorage.setItem('backerfee-goal-v1',String(n));v4Goal=n;v4Dashboard();}catch{w32Say('Unable to save goal.');}});
v4Preview();v4Dashboard();

/* Recovery snapshot: whitelist only application-owned data; never restore confirmation flags. */
const v4BackupKeys=[STORAGE_KEYS.settings,STORAGE_KEYS.singleDraft,STORAGE_KEYS.batchDraft,v3Key,w32Key,'backerfee-shortcuts-v1','backerfee-last-completion-v1',v4OrderKey,'backerfee-goal-v1'];
w32('v4Backup').addEventListener('click',()=>{
 try{saveSingleDraft();saveBatchDraft();const data=Object.fromEntries(v4BackupKeys.map(key=>[key,localStorage.getItem(key)]));w33Download('backerfee-local-backup.json',JSON.stringify({format:'backerfee-local',version:1,data},null,2),'application/json');}catch{w32Say('Unable to export local backup.');}
});
w32('v4Restore').addEventListener('change',async e=>{
 const file=e.target.files?.[0];e.target.value='';if(!file)return;
 try{
  if(file.size>4000000)throw new Error('Backup too large');
  const backup=JSON.parse(await file.text());
  if(backup?.format!=='backerfee-local'||backup.version!==1||!backup.data||Array.isArray(backup.data))throw new Error('Invalid backup');
  // Recover preferences, history and drafts through bounded, typed validation.
  const data=backup.data,parse=key=>data[key]==null?null:JSON.parse(data[key]);
  const changes=new Map();
  const text=v=>typeof v==='string'?v.slice(0,64):'';
  const settings=parse(STORAGE_KEYS.settings);
  if(settings){if(typeof settings!=='object'||Array.isArray(settings))throw new Error('Invalid settings');const clean={};for(const k of ['backer','discount','shippingAdjustment','taxRate','customDiscount'])clean[k]=text(settings[k]);if(['light','dark'].includes(settings.theme))clean.theme=settings.theme;changes.set(STORAGE_KEYS.settings,JSON.stringify(clean));}
  const savedLock=data['backerfee-last-completion-v1'];if(typeof savedLock==='string'&&savedLock.length<=100000&&!w33Recorded)changes.set('backerfee-last-completion-v1',savedLock);
  const draft=parse(STORAGE_KEYS.singleDraft);
  if(draft){if(typeof draft!=='object'||Array.isArray(draft))throw new Error('Invalid draft');const clean={};for(const k of ['backer','discount','adjAmount','adjShip','taxRate'])clean[k]=text(draft[k]);Object.assign(clean,{adjUseTax:draft.adjUseTax!==false,adjTax:'',adjMintedTotal:'',adjTaxEdited:false});changes.set(STORAGE_KEYS.singleDraft,JSON.stringify(clean));}
  const rows=parse(STORAGE_KEYS.batchDraft);
  if(rows){if(!Array.isArray(rows)||rows.length>100)throw new Error('Invalid batch');changes.set(STORAGE_KEYS.batchDraft,JSON.stringify(rows.map((r,i)=>({id:i+1,name:text(r.name),backer:text(r.backer),discount:text(r.discount),amount:text(r.amount),ship:text(r.ship),tax:'',mintedTotal:'',taxEdited:false,useTax:r.useTax!==false,amountEdited:r.amountEdited===true}))));}
  const prefs=parse(v3Key);
  if(prefs){const clean=normalizePreferences(prefs);clean.history=[];if(Array.isArray(prefs.history))clean.history=prefs.history.slice(0,100).filter(x=>x&&typeof x.at==='string'&&x.draft&&typeof x.draft==='object').map(x=>({at:x.at,draft:{backer:text(x.draft.backer),discount:text(x.draft.discount),adjAmount:text(x.draft.adjAmount),adjShip:text(x.draft.adjShip),adjUseTax:x.draft.adjUseTax!==false,adjTax:'',adjMintedTotal:'',adjTaxEdited:false}}));changes.set(v3Key,JSON.stringify(clean));}
  const activity=parse(w32Key);
  if(activity){if(!Array.isArray(activity)||activity.length>2000||activity.some(r=>!r||!w33Date(r.day)||!Number.isSafeInteger(r.cents)||r.cents<0||r.cents>300000000000||!Number.isFinite(Date.parse(r.at))))throw new Error('Invalid activity');changes.set(w32Key,JSON.stringify(activity.map(({day,at,cents})=>({day,at,cents}))));}
  const orders=parse(v4OrderKey);
  if(orders){if(!Array.isArray(orders)||orders.length>5000||orders.some(o=>!o||!o.ref||normalizeOrderReference(o.ref)!==o.ref||!['pending','confirmed','completed'].includes(o.status)))throw new Error('Invalid orders');const merged=new Map(v4Orders.map(o=>[o.ref,o]));for(const o of orders){if(merged.get(o.ref)?.status!=='completed')merged.set(o.ref,{ref:o.ref,status:o.status==='confirmed'?'pending':o.status,at:text(o.at)});}if(merged.size>5000)throw new Error('Order limit');changes.set(v4OrderKey,JSON.stringify([...merged.values()]));}
  const keys=parse('backerfee-shortcuts-v1');if(keys){if(!w32ValidKeys(keys))throw new Error('Invalid shortcuts');changes.set('backerfee-shortcuts-v1',JSON.stringify(Object.fromEntries(Object.keys(w32Defaults).map(a=>[a,keys[a]]))));}
  const goal=Number(data['backerfee-goal-v1']);if(Number.isInteger(goal)&&goal>=0&&goal<=10000)changes.set('backerfee-goal-v1',String(goal));
  if(!changes.size)throw new Error('Empty backup');
  if(!window.confirm('Restore saved local drafts, preferences and activity? Draft tax and total confirmations will be cleared. Existing completed references will be preserved.'))return;
  v4WriteLocal(changes);
  location.reload();
 }catch{w32Say('Unable to restore backup. Check file validity and available local storage.');}
});
